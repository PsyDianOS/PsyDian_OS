//! Tasks: independent flows of control inside the kernel.
//!
//! A [`Task`] is what the scheduler will switch between. So far a task can be
//! created, with its own stack, but nothing runs it yet: the context switch
//! and the scheduler build on this module.

pub mod stack;

use crate::memory::MemoryError;
use core::fmt;
use core::sync::atomic::{AtomicU64, Ordering};
use stack::Stack;
use x86_64::VirtAddr;

/// Identifies a task for as long as the kernel runs. Ids are not reused: 64
/// bits are enough to never run out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct TaskId(u64);

impl TaskId {
    /// The flow of control that booted the kernel.
    pub const BOOT: TaskId = TaskId(0);

    fn next() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(TaskId::BOOT.0 + 1);
        Self(NEXT.fetch_add(1, Ordering::Relaxed))
    }

    pub const fn as_u64(self) -> u64 {
        self.0
    }
}

impl fmt::Display for TaskId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Passes width and alignment (`{:>4}`) on, which tables rely on.
        fmt::Display::fmt(&self.0, f)
    }
}

/// What a task is doing right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskState {
    /// Can run and waits for its turn.
    Ready,
    /// The CPU is executing it.
    Running,
    /// Waits until a point in time.
    Sleeping,
    /// Finished; it will never run again.
    Exited,
}

impl TaskState {
    pub const fn as_str(self) -> &'static str {
        match self {
            TaskState::Ready => "ready",
            TaskState::Running => "running",
            TaskState::Sleeping => "sleeping",
            TaskState::Exited => "exited",
        }
    }
}

impl fmt::Display for TaskState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.pad(self.as_str())
    }
}

/// The function a task runs. The task ends when it returns.
pub type Entry = fn();

/// One task.
#[derive(Debug)]
pub struct Task {
    id: TaskId,
    name: &'static str,
    state: TaskState,
    /// Where the task's stack pointer was when it last stopped running. Only
    /// meaningful while the task is not `Running`.
    stack_pointer: VirtAddr,
    /// What to run on the new stack. `None` for the boot task, which is
    /// already running.
    entry: Option<Entry>,
    /// `None` for the boot task, which runs on the bootloader's stack.
    stack: Option<Stack>,
}

impl Task {
    /// Creates a task that is ready to run `entry` on a new, empty stack.
    pub fn new(name: &'static str, entry: Entry) -> Result<Self, MemoryError> {
        let stack = Stack::new()?;
        Ok(Self {
            id: TaskId::next(),
            name,
            state: TaskState::Ready,
            stack_pointer: stack.top(),
            entry: Some(entry),
            stack: Some(stack),
        })
    }

    /// Describes the flow of control that booted the kernel, so that it can
    /// take part in scheduling like every other task. It becomes the idle task.
    pub const fn boot() -> Self {
        Self {
            id: TaskId::BOOT,
            name: "idle",
            state: TaskState::Running,
            stack_pointer: VirtAddr::zero(),
            entry: None,
            stack: None,
        }
    }

    pub fn id(&self) -> TaskId {
        self.id
    }

    pub fn name(&self) -> &'static str {
        self.name
    }

    pub fn state(&self) -> TaskState {
        self.state
    }

    pub fn stack_pointer(&self) -> VirtAddr {
        self.stack_pointer
    }

    pub fn entry(&self) -> Option<Entry> {
        self.entry
    }

    pub fn stack(&self) -> Option<&Stack> {
        self.stack.as_ref()
    }
}

#[cfg(test)]
fn do_nothing() {}

#[test_case]
fn a_new_task_is_ready_to_run_on_an_empty_stack() {
    let task = Task::new("worker", do_nothing).unwrap();
    assert_ne!(task.id(), TaskId::BOOT);
    assert_eq!(task.name(), "worker");
    assert_eq!(task.state(), TaskState::Ready);
    assert!(task.entry().is_some());

    let stack = task.stack().expect("a new task has its own stack");
    assert_eq!(task.stack_pointer(), stack.top());
    assert!(crate::memory::translate(stack.bottom()).is_some());
    assert!(crate::memory::translate(stack.guard_page()).is_none());
}

#[test_case]
fn task_ids_are_unique_and_zero_is_the_boot_task() {
    let first = Task::new("first", do_nothing).unwrap();
    let second = Task::new("second", do_nothing).unwrap();
    assert!(first.id() > TaskId::BOOT);
    assert!(second.id() > first.id());

    let boot = Task::boot();
    assert_eq!(boot.id().as_u64(), 0);
    assert_eq!(boot.state(), TaskState::Running);
    assert!(boot.stack().is_none());
    assert!(boot.entry().is_none());
}

#[test_case]
fn ids_and_states_line_up_in_tables() {
    use core::fmt::Write;
    let mut text: crate::fixed::FixedString<32> = crate::fixed::FixedString::new();
    let _ = write!(text, "{:>3} {:<9}|", TaskId::BOOT, TaskState::Ready);
    assert_eq!(text, "  0 ready    |");
}
