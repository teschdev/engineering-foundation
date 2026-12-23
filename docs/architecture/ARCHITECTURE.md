# Core architecture
CLI composition root → application use cases → domain core. Adapters and infrastructure implement public contracts; reporting consumes results. Core must not import framework, CLI, commercial or concrete filesystem implementations.

Model Workspace, Project, Technology, CapabilityDefinition, CapabilityImplementation, Policy, Assessment, Evidence, Finding, Recommendation. Workspace may contain multiple projects and shared configuration. Scope identifiers distinguish workspace/project/module/file. Resolve implementations by technology, version, tool and applicability, not by hardcoded Angular branches in core. Composition rather than inheritance: JS ecosystem + TS + Angular + tool adapters. Future language/CI/agent adapters follow same contracts.

Flow: discovery → adapter resolution → capability resolution → evidence collection/assessment → policy evaluation → findings → recommendations → report. Errors isolated per assessment where safe. Deterministic ordering and stable identifiers; timestamps are metadata. No queues or persistent orchestration.

Hybrid architecture: recognize reference patterns, discover existing structures, request confirmation for ambiguity in future interactive workflows; passive audit reports unknown instead of guessing. Never impose standalone, Signals, OnPush, zoneless or a particular state library universally.

Plugin-ready: public contracts and internal registration; no dynamic loading or marketplace. AI advisory future, never sufficient evidence of enforcement.
