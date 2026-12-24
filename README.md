<p align="center"><img src="public/nexus.png" alt="NexusAI" width="104"></p>

<h1 align="center">NexusAI</h1>

<p align="center">Run Codex, Claude Code and Antigravity in one macOS workspace.</p>

<p align="center"><a href="https://github.com/kemalcanbora/NexusAI/releases/latest"><strong>Download for Apple Silicon</strong></a> · <a href="#first-project">First project</a> · <a href="#build-from-source">Build from source</a></p>

![NexusAI on macOS with project chats, model selection and usage indicators](docs/nexusai.png)

NexusAI is an independent Electron desktop client for coding with multiple agents. Ask two models the same question, hand a research report to a developer, or have a second agent review changes in a Git worktree. Switch models without moving your project or copying chat transcripts.

## Install on macOS

1. Download the **arm64 DMG** from [Releases](https://github.com/kemalcanbora/NexusAI/releases/latest). This build targets Apple Silicon.
2. Open the disk image, drag **NexusAI** to **Applications**, and eject the image.
3. Launch NexusAI. Open **Accounts** in the top right and install or sign in to the providers you want to use. The built-in installer requires [Homebrew](https://brew.sh/). Existing supported CLI sessions are detected automatically.

**Signing** · Version 0.1.0 is ad hoc signed locally. It has no Developer ID signature or Apple notarization. macOS may block a downloaded copy. You can also build from source. To verify the download, put the DMG and its matching checksum in the same folder and run the following command there.

```sh
shasum -a 256 -c NexusAI-0.1.0-macOS-arm64.dmg.sha256
```

## First project

Choose **Choose folder** and select a trusted Git repository. Start with **Single** and ask the agent to explain the test suite. Enable **Edit files** when you want changes. The first write from the main folder creates a detached worktree from Git HEAD. It requires a commit and excludes uncommitted changes in the main folder.

| Mode | What happens |
| --- | --- |
| Single | One agent responds. Change provider or model before the next turn. |
| Parallel | Two agents respond independently. Each gets its own worktree when editing. |
| Team | One agent plans, two agents take separate tasks, then each reviews the other’s work. |
| Workflow | Selected roles run in order in one working folder. Each receives earlier reports. |

For a guided handoff, choose **Workflow → Edit roles**. Assign research to Claude Code, development to an available Gemini model in Antigravity, and review and testing to Codex. Planning and fixes are optional. Each enabled step consumes a separate provider request. A failed provider request stops later steps. Retrying starts the workflow again.

Use **+** beside a project to open a fresh chat with its folder and memory. Switch worktrees with **Working folder**. Inspect and merge changes yourself. Stopping a task preserves edits already made.

## Accounts and limits

NexusAI uses the [Codex App Server](https://developers.openai.com/codex/app-server/), [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) and [Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript), and [Antigravity CLI](https://antigravity.google/docs/cli/headless/). Authentication stays with each provider. NexusAI does not copy account tokens.

- Model lists come from the installed tools. Access and billing depend on the provider, account and local configuration.
- Click a usage ring for reset times and shared limits. Missing quota data remains unknown. Claude’s usage query is experimental and may require a CLI update.
- Claude research uses WebSearch and WebFetch. The Claude app’s Research feature is separate. Claude shell access is disabled. Antigravity is instructed to use file tools only in workflows. Codex reports test commands and exit codes when available.

## Privacy and permissions

Only open trusted projects. CLI permissions, extensions and local settings govern which files and commands agents can access. Git worktrees isolate edits but provide no security boundary. Read-only approvals can be remembered for the same chat and settings until the window closes. Edit requests require separate approval.

Chat history, text attachments and project records are stored locally in plain text. Requests send the current prompt, attachments and recent context to the selected providers. A workflow shares prior reports with subsequent agents. Avoid including secrets.

| Context | Limit |
| --- | --- |
| UTF-8 attachments | 120 KB total per message |
| Recent chat context | 40,000 characters |
| Project notes | 6,000 characters |
| Task memory | Last 100 entries stored, up to 24,000 recent characters shared, plus a bounded Git status summary |
| Workflow handoff | Up to 12,000 characters per earlier report |

Deleting a chat leaves project memory and files intact. Use **Project memory → Clear memory** to remove notes and task records separately. Provider-side data and CLI logs follow the provider’s own policies.

## Build from source

Use macOS, Git, Node.js 24 and npm. The packaged app includes the Electron runtime. Install provider CLIs separately or through **Accounts**.

```sh
git clone https://github.com/kemalcanbora/NexusAI.git
cd NexusAI
npm ci
npm test
npm start
```

| Command | Purpose |
| --- | --- |
| `npm run build` | Check TypeScript and build the renderer and SDK bridge |
| `npm run smoke` | Exercise the desktop UI with a temporary profile and live CLI catalog queries. All three providers must be available. |
| `npm run icons` | Regenerate the macOS and UI icons from the logo |
| `npm run package:mac` | Build and locally sign the app for the current Mac architecture |
| `npm run dmg:mac` | Create and verify a DMG and SHA-256 checksum under `release/` |
