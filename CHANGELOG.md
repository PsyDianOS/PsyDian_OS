# Changelog

Notable changes to PsyDian, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Before 1.0, a minor version may change anything.

Add a line under **Unreleased** in the pull request that makes a change users or contributors will notice.

## [Unreleased]

### Added

- `meminfo` shows how full the kernel heap is, as a percentage ([#54])
- Discord community link on the website ([#49])
- Capybara logo on the website and in the README
- Roadmap and the current team on the website, instead of the eight-week plan
- Kernel: a task type, with a 16 KiB stack and an unmapped guard page for every task; nothing runs tasks yet ([#28])

### Changed

- `uptime` and `info` show long uptimes as hours, minutes and seconds ([#54])
- Dangerous AI suggestions are listed as `[DANGER: blocked]` instead of being hidden; `run` still never starts them ([#52])

### Fixed

- The AI Bridge answers questions that are not about the last diagnostic ([#51])
- `ai` accepts questions longer than eight words
- The comment bot ignores commands named after built-in JavaScript properties
- CI works for pull requests from forks

## [0.1.0] - 2026-12-03

The first release: a bare-metal x86_64 kernel that turns its failures into structured diagnostics, and an AI Bridge that explains them. See the [release notes][0.1.0] for the full list and known limitations.

### Added

- Kernel that boots in QEMU, with exceptions, interrupts, paging and a 1 MiB heap
- Shell with line editing, history, tab completion and 14 commands
- Structured diagnostic records with error codes, sent as `@PSY` frames on the serial port
- AI Bridge for Gemini, OpenRouter, OmniRoute, Ollama, Claude and an offline mock
- Two safety checks on every AI suggestion: in the bridge and in the kernel's risk policy
- One-command installer and the `psydian` command
- Tests in QEMU, an end-to-end smoke test, CI and comment commands for pull requests

[Unreleased]: https://github.com/PsyDianOS/PsyDian_OS/compare/v0.1.0...main
[0.1.0]: https://github.com/PsyDianOS/PsyDian_OS/releases/tag/v0.1.0
[#28]: https://github.com/PsyDianOS/PsyDian_OS/issues/28
[#49]: https://github.com/PsyDianOS/PsyDian_OS/pull/49
[#51]: https://github.com/PsyDianOS/PsyDian_OS/pull/51
[#52]: https://github.com/PsyDianOS/PsyDian_OS/pull/52
[#54]: https://github.com/PsyDianOS/PsyDian_OS/pull/54
