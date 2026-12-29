# Known Limitations

1. **Interactive GUI Verification**: All automated tests (`39/39`), `node --check` (`60/60`), live `hc` runtime probes, live Windows CIM probes, and `herdr-app check` passed, but direct mouse/keyboard click-through inside the Herdr Desktop GUI window was not executed from this CLI session.
2. **Monitoring & Scheduling Availability**: Health monitoring and scheduled task execution operate while Herdr Desktop is open; they do not run as an OS daemon after application closure or machine sleep.
3. **Provider Token & Billing Telemetry**: Connected CLI providers do not expose token counts or billing data to Herdr; Analytics marks provider usage as `Unavailable`.
4. **Hardware Metrics**: GPU utilization, Disk I/O, and Temperature are marked `Unavailable` when not exposed by Windows CIM/WMI.
5. **Code Intelligence Parsing**: Uses deterministic regex/line-based symbol extraction with explicit `text_fallback` for unsupported extensions rather than full compiler ASTs.
6. **Provider-Direct Commands**: Commands executed directly by provider agents outside ITCC wrappers are audited post-execution (`provider_post_audit`) rather than intercepted pre-execution.
