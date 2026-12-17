//! A task that overflows its stack must hit the guard page, and the stack of
//! the task below must stay intact. The overflow arrives as a double fault
//! (EXC-008): the CPU has no room left on the full stack to report the page
//! fault itself.

#![no_std]
#![no_main]

use bootloader_api::{BootInfo, entry_point};
use core::panic::PanicInfo;
use core::sync::atomic::{AtomicU64, Ordering};
use kernel::task::Task;
use kernel::task::stack::STACK_SIZE;
use kernel::{QemuExitCode, diagnostics, exit_qemu, serial_println};
use x86_64::registers::control::Cr2;

/// Written all over the stack of the neighbouring task.
const PATTERN: u64 = 0x5053_5944_4941_4e21;

static NEIGHBOUR_BOTTOM: AtomicU64 = AtomicU64::new(0);
static GUARD_PAGE: AtomicU64 = AtomicU64::new(0);

entry_point!(main, config = &kernel::BOOTLOADER_CONFIG);

fn main(boot_info: &'static mut BootInfo) -> ! {
    kernel::init(boot_info);
    serial_println!("task_stack_overflow::guard_page_stops_the_overflow...");

    let neighbour = Task::new("neighbour", || {}).unwrap();
    let task = Task::new("overflow", || {}).unwrap();
    let neighbour_stack = neighbour.stack().unwrap();
    let stack = task.stack().unwrap();
    // The overflow grows towards the neighbour, one guard page away.
    assert_eq!(stack.guard_page(), neighbour_stack.top());

    for word in neighbour_words(neighbour_stack.bottom().as_u64()) {
        // Safety: inside a mapped stack that nothing runs on.
        unsafe { word.write_volatile(PATTERN) };
    }
    NEIGHBOUR_BOTTOM.store(neighbour_stack.bottom().as_u64(), Ordering::Relaxed);
    GUARD_PAGE.store(stack.guard_page().as_u64(), Ordering::Relaxed);

    // There is no context switch yet, so move to the task's stack by hand.
    // Safety: the stack is mapped, empty and 16-byte aligned, nothing else
    // uses it, and `overflow` never returns to the old one.
    unsafe {
        core::arch::asm!(
            "mov rsp, {stack}",
            "call {overflow}",
            "ud2",
            stack = in(reg) stack.top().as_u64(),
            overflow = sym start_overflow,
            options(noreturn),
        )
    }
}

fn neighbour_words(bottom: u64) -> impl Iterator<Item = *mut u64> {
    (0..STACK_SIZE / size_of::<u64>()).map(move |index| (bottom as *mut u64).wrapping_add(index))
}

extern "C" fn start_overflow() -> ! {
    overflow(0);
    serial_println!("[failed] execution continued after the stack overflow");
    exit_qemu(QemuExitCode::Failed);
    kernel::hlt_loop();
}

/// Recurses until the stack is full. The result is used after the call, so
/// the compiler cannot turn the recursion into a loop.
#[allow(unconditional_recursion)]
fn overflow(depth: u64) -> u64 {
    core::hint::black_box(overflow(depth + 1)) + depth
}

#[panic_handler]
fn panic(info: &PanicInfo) -> ! {
    // Read first: reporting must not change it, but a later fault would.
    let fault_address = Cr2::read_raw();
    let id = kernel::panic::capture(info);

    let guard = GUARD_PAGE.load(Ordering::Relaxed);
    let reported = diagnostics::find(id.0).is_some_and(|record| record.code == "EXC-008");
    let in_guard_page = guard != 0 && (guard..guard + 4096).contains(&fault_address);
    let neighbour = NEIGHBOUR_BOTTOM.load(Ordering::Relaxed);
    let intact = neighbour != 0
        // Safety: the neighbour's stack was mapped and filled before.
        && neighbour_words(neighbour).all(|word| unsafe { word.read_volatile() } == PATTERN);

    serial_println!(
        "fault at {:#x}: reported {}, in guard page {}, neighbour intact {}",
        fault_address,
        reported,
        in_guard_page,
        intact
    );
    if reported && in_guard_page && intact {
        serial_println!("[ok]");
        exit_qemu(QemuExitCode::Success);
    } else {
        serial_println!("[failed]");
        exit_qemu(QemuExitCode::Failed);
    }
    kernel::hlt_loop();
}
