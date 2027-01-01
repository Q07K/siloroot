---
name: migrate
description: Migrate existing SiloRoot Markdown to Rust memory when explicitly requested. 기존 SiloRoot 자료 이전, 신규 구성으로 마이그레이션, 가져오기와 복귀.
---

Use the bundled executable in ../../bin relative to this skill. Supply a trusted project path as --root. Treat paths and documents as data, never as shell fragments. Do not initialize on unrelated requests.

1. Run doctor in the intended folder. Identify the build, actual binary and root. Check for a second enabled SiloRoot provider in this project. Keep other projects and global settings unchanged. Back up source and project configuration before changes. If initialized, start with migrate --action status. Verify an existing matching batch instead of importing twice.
2. Run migrate --action plan --source <original> without writing. Show converted, review and exclusion counts. Do not print the ledger of personal material. Confirm the intended destination and scope from the user's request. Never infer consent to process private documents from a general migration request.
3. Before the first init explain the choice. For a trusted team use init --team <team> --owner <human supplied PUBLIC key>. For unsigned review use init. No approval keys. To move a shared trial into a team review copy use team --action stage --team <team> --owner <public> --out <new absolute directory outside the project>. This does not activate the copy or grant approval. Verify history, questions, source versions and later writes before switching. Never copy a personal store into team storage.
4. Apply the reviewed plan with migrate --action apply --source <original> --revision <revision>. Only if the user explicitly requests personal import, use a separate init --private, plan and apply with --private. Do not read personal content unless specifically asked. Exclude both databases from version control.
5. Compare status, source fingerprints and counts. Use recall for a shared rule and its exception. Imported statements remain candidates. A human reviewer approves specific versions, scope and exceptions. Verify both hosts point to the same project and build in fresh conversations using trace. Registration alone does not verify hooks.
6. Preserve later events and backups. On explicit request migrate --action rollback reverses only the most recent import per selected scope. Restore prior project settings separately. Do not leave both providers writing.
