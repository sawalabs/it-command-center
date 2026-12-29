# Workflow Builder (MVP 10)

Implemented in [workflow-service.js](file:///C:/Users/man/it-command-center/mods/itcc/workflow-service.js) and [workflow-modal.js](file:///C:/Users/man/it-command-center/mods/itcc/workflow-modal.js):
- **Scopes**: `global_template`, `workspace`, `component`.
- **5 Editable Starter Templates**: `tpl-feature-dev`, `tpl-bug-fix`, `tpl-code-analysis`, `tpl-documentation`, `tpl-security-assessment`.
- **14 Stage Types**: `planning`, `analysis`, `implementation`, `security_review`, `code_review`, `build`, `test`, `documentation`, `revision`, `human_approval`, `learning_evaluation`, `custom_agent`, `authorized_command`, `conditional_decision`.
- **Graph Validation**: Rejects circular dependencies, missing references, unavailable role assignments, missing mandatory `human_approval`, or `learning_evaluation` placed before `human_approval`.
- **Cloning & Versioning**: Global templates can be cloned into workspace-specific workflows without mutating the global template; edits snapshot previous stage versions.
