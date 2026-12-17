//! Kernel stacks for tasks.
//!
//! All task stacks live in one virtual region that is used for nothing else.
//! It is divided into equal slots, one per stack:
//!
//! ```text
//! lower addresses                                      higher addresses
//! | guard page | stack (16 KiB) | guard page | stack (16 KiB) | ...
//! |   slot 0                    |   slot 1                    |
//!              ^ bottom         ^ top: the stack grows down from here
//! ```
//!
//! The guard page is never mapped. A task that uses more stack than it has
//! runs into it and faults, instead of silently overwriting the stack of the
//! task in the slot below. The CPU cannot push a page fault's stack frame onto
//! the full stack either, so it raises a double fault, whose handler runs on
//! its own stack (see [`crate::gdt`]).

use crate::memory::{self, MemoryError};
use core::sync::atomic::{AtomicUsize, Ordering};
use x86_64::VirtAddr;
use x86_64::structures::paging::PageTableFlags;

const PAGE_SIZE: usize = 4096;

/// Usable size of a task's stack: 16 KiB.
///
/// Reporting a panic takes about 12 KiB of it in a debug build. If a task
/// panics with less than that left, the report itself overflows the stack and
/// the kernel halts with only "Panic while handling a panic". Keep this in mind
/// before real work runs on task stacks.
pub const STACK_SIZE: usize = 4 * PAGE_SIZE;

/// One guard page and the stack above it.
const SLOT_SIZE: usize = PAGE_SIZE + STACK_SIZE;

/// Start of the stack region in virtual memory. Like the heap's address, any
/// unused one works; this one is easy to recognise in a fault report.
pub const REGION_START: usize = 0x_5555_5555_0000;

/// Number of slots in the region (20 MiB of addresses, not of memory: a slot
/// takes up memory only once a stack is created in it).
pub const MAX_STACKS: usize = 1024;

/// The first slot that was never used.
static NEXT_SLOT: AtomicUsize = AtomicUsize::new(0);

/// A mapped kernel stack with an unmapped guard page below it.
///
/// Owning a `Stack` means owning its memory, so it can be neither copied nor
/// cloned. Dropping it does not give the memory back yet: the frame allocator
/// cannot take frames back until tasks can exit.
#[derive(Debug)]
pub struct Stack {
    guard_page: VirtAddr,
}

impl Stack {
    /// Maps a stack in the next free slot.
    ///
    /// If memory runs out halfway, the slot stays partly mapped and is never
    /// used again, so no later stack can end up with another one's pages.
    pub fn new() -> Result<Self, MemoryError> {
        let slot = NEXT_SLOT
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |slot| {
                (slot < MAX_STACKS).then_some(slot + 1)
            })
            .map_err(|_| MemoryError::OutOfStackSlots)?;

        let stack = Self {
            guard_page: VirtAddr::new((REGION_START + slot * SLOT_SIZE) as u64),
        };
        // Data only: nothing on a stack should ever run as code.
        let flags = PageTableFlags::PRESENT | PageTableFlags::WRITABLE | PageTableFlags::NO_EXECUTE;
        memory::map_new_pages(stack.bottom(), STACK_SIZE / PAGE_SIZE, flags)?;
        Ok(stack)
    }

    /// Start of the unmapped page below the stack.
    pub fn guard_page(&self) -> VirtAddr {
        self.guard_page
    }

    /// Lowest usable address.
    pub fn bottom(&self) -> VirtAddr {
        self.guard_page + PAGE_SIZE as u64
    }

    /// The address just above the stack, where an empty stack's pointer
    /// starts. Page-aligned, and so also 16-byte aligned as the ABI requires.
    pub fn top(&self) -> VirtAddr {
        self.bottom() + STACK_SIZE as u64
    }
}

#[test_case]
fn the_whole_stack_is_mapped_and_the_guard_page_is_not() {
    let stack = Stack::new().unwrap();
    assert_eq!(stack.top() - stack.bottom(), STACK_SIZE as u64);
    assert!(stack.top().is_aligned(16_u64));

    for offset in (0..STACK_SIZE).step_by(PAGE_SIZE) {
        assert!(memory::translate(stack.bottom() + offset as u64).is_some());
    }
    assert!(memory::translate(stack.top() - 1).is_some());

    assert!(memory::translate(stack.guard_page()).is_none());
    assert!(memory::translate(stack.bottom() - 1).is_none());
    // The slot above starts with its own guard page.
    assert!(memory::translate(stack.top()).is_none());
}

#[test_case]
fn stacks_do_not_share_memory() {
    let first = Stack::new().unwrap();
    let second = Stack::new().unwrap();
    // Exactly one guard page lies between two neighbours.
    assert_eq!(second.guard_page(), first.top());

    // Fill both completely, then check that neither changed the other.
    let words = STACK_SIZE / size_of::<u64>();
    for (stack, value) in [(&first, 0x1111_u64), (&second, 0x2222)] {
        let start: *mut u64 = stack.bottom().as_mut_ptr();
        for index in 0..words {
            // Safety: inside a mapped, writable stack that nothing runs on.
            unsafe { start.add(index).write_volatile(value) };
        }
    }
    for (stack, value) in [(&first, 0x1111_u64), (&second, 0x2222)] {
        let start: *const u64 = stack.bottom().as_ptr();
        for index in 0..words {
            // Safety: as above.
            assert_eq!(unsafe { start.add(index).read_volatile() }, value);
        }
    }
}

#[test_case]
fn a_stack_uses_only_the_frames_it_needs() {
    // One page table covers 2 MiB. The first stack makes sure there is one
    // where it ends; the second needs another only if it ends in a new block.
    let table = |stack: &Stack| (stack.top() - 1).as_u64() / (2 * 1024 * 1024);

    let first = Stack::new().unwrap();
    let before = memory::stats().unwrap().allocated_frames;
    let second = Stack::new().unwrap();
    let after = memory::stats().unwrap().allocated_frames;

    let new_tables = usize::from(table(&second) != table(&first));
    assert_eq!(after - before, STACK_SIZE / PAGE_SIZE + new_tables);
}
