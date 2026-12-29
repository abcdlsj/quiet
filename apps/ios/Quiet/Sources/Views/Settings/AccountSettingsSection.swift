import SwiftUI

struct AccountSettingsSection: View {
    @Environment(QuietStore.self) private var store
    @Binding var connectExpanded: Bool

    @State private var serverURLInput = ""
    @State private var showRecoveryLogin = false
    @State private var recoveryHandle = ""
    @State private var recoveryKeyInput = ""
    @State private var unlockKeyInput = ""

    private var status: AccountStatus? { store.accountStatus }

    private var statusBadgeText: String {
        guard let status else { return "Local" }
        if !status.signedIn { return "Signed Out" }
        if !status.vaultUnlocked { return "Vault Locked" }
        if status.syncPaused { return "Paused" }
        return status.syncing ? "Syncing" : "Synced"
    }

    var body: some View {
        if let status, status.configured {
            configuredSection(status: status)
        } else if connectExpanded {
            connectSection
        }
    }

    private var connectSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 10) {
                Text("Server URL")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(QuietPalette.inkSecondary)
                QuietField(placeholder: "https://account.example.com", text: $serverURLInput)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)

                HStack(spacing: 10) {
                    Button {
                        let target = serverURLInput.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !target.isEmpty else { return }
                        Task {
                            await store.accountConnectServer(target)
                            if store.accountStatus?.configured == true {
                                serverURLInput = ""
                                connectExpanded = false
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if store.isAccountBusy {
                                ProgressView()
                                    .controlSize(.small)
                                    .tint(QuietPalette.inkMuted)
                            }
                            Text("Connect")
                        }
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(
                            serverURLInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isAccountBusy
                                ? QuietPalette.inkMuted
                                : QuietPalette.fabInk
                        )
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .background(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(
                                    serverURLInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isAccountBusy
                                        ? QuietPalette.bgHover
                                        : QuietPalette.fabBg
                                )
                        )
                    }
                    .buttonStyle(QuietScaleButtonStyle())
                    .disabled(serverURLInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isAccountBusy)

                    Button("Cancel") {
                        connectExpanded = false
                    }
                    .font(.system(size: 15))
                    .foregroundStyle(QuietPalette.inkSecondary)
                    .frame(minWidth: 72, minHeight: 40)
                }

                if let err = store.accountError, !err.isEmpty {
                    Text(err)
                        .font(.system(size: 12.5))
                        .foregroundStyle(QuietPalette.danger)
                }
            }
            .padding(.vertical, 4)
        } header: {
            Text("Account")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(QuietPalette.inkSecondary)
                .textCase(nil)
                .id("account")
        } footer: {
            Text("Quiet runs offline on this device. Connect a self-hosted ID server to sync settings and storage credentials.")
                .font(.system(size: 12.5))
                .foregroundStyle(QuietPalette.inkMuted)
        }
        .listRowBackground(QuietPalette.bgElevated)
        .listRowSeparatorTint(QuietPalette.hairline)
    }

    private func configuredSection(status: AccountStatus) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(status.serverUrl)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 8)
                    Text(statusBadgeText)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(QuietPalette.inkSecondary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .stroke(QuietPalette.hairline, lineWidth: 1)
                        )
                }

                if let user = status.user {
                    Text(user.handle.isEmpty ? user.email : "@\(user.handle) · \(user.email)")
                        .font(.system(size: 13))
                        .foregroundStyle(QuietPalette.inkSecondary)
                }

                Text(status.deviceName.isEmpty ? status.deviceId : status.deviceName)
                    .font(.system(size: 12.5))
                    .foregroundStyle(QuietPalette.inkMuted)
            }
            .padding(.vertical, 2)

            if !status.signedIn {
                Button {
                    Task { await store.accountStartBrowserSignIn() }
                } label: {
                    Label("Sign In via Browser", systemImage: "safari")
                        .font(.system(size: 15))
                        .foregroundStyle(QuietPalette.inkPrimary)
                }
                .disabled(store.isAccountBusy)

                if let pending = status.pendingDevice {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Enter this code on a signed-in browser:")
                            .font(.system(size: 12.5))
                            .foregroundStyle(QuietPalette.inkMuted)
                        Text(pending.userCode)
                            .font(.system(size: 18, weight: .semibold, design: .monospaced))
                            .tracking(2)
                            .foregroundStyle(QuietPalette.inkPrimary)
                            .textSelection(.enabled)
                        Text(pending.verificationUri)
                            .font(.system(size: 12))
                            .foregroundStyle(QuietPalette.inkSecondary)
                            .lineLimit(2)
                        Button("Cancel Device Sign-In") {
                            Task { await store.accountCancelDeviceSignIn() }
                        }
                        .font(.system(size: 13.5))
                        .foregroundStyle(QuietPalette.inkSecondary)
                        .padding(.top, 2)
                    }
                    .padding(.vertical, 4)
                } else {
                    Button {
                        Task { await store.accountStartDeviceSignIn() }
                    } label: {
                        Label("Sign In via Device Code", systemImage: "qrcode")
                            .font(.system(size: 15))
                            .foregroundStyle(QuietPalette.inkPrimary)
                    }
                    .disabled(store.isAccountBusy)
                }

                Button {
                    showRecoveryLogin.toggle()
                } label: {
                    Label(
                        showRecoveryLogin ? "Hide Recovery Key Login" : "Sign In with Recovery Key…",
                        systemImage: "key"
                    )
                    .font(.system(size: 15))
                    .foregroundStyle(QuietPalette.inkSecondary)
                }

                if showRecoveryLogin {
                    VStack(alignment: .leading, spacing: 8) {
                        QuietField(placeholder: "Handle or Email", text: $recoveryHandle)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        QuietField(placeholder: "Recovery Key", text: $recoveryKeyInput, isSecure: true)
                        Button("Sign In") {
                            let h = recoveryHandle.trimmingCharacters(in: .whitespacesAndNewlines)
                            let k = recoveryKeyInput.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !h.isEmpty, !k.isEmpty else { return }
                            Task {
                                await store.accountLoginWithRecoveryKey(handle: h, recoveryKey: k)
                                if store.accountStatus?.signedIn == true {
                                    recoveryKeyInput = ""
                                    showRecoveryLogin = false
                                }
                            }
                        }
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .disabled(store.isAccountBusy)
                    }
                    .padding(.vertical, 4)
                }
            } else {
                if !status.vaultUnlocked {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Enter your recovery key to unlock synced settings and storage credentials.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(QuietPalette.inkMuted)
                        QuietField(placeholder: "Recovery Key", text: $unlockKeyInput, isSecure: true)
                        Button("Unlock Vault") {
                            let k = unlockKeyInput.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !k.isEmpty else { return }
                            Task {
                                await store.accountUnlockWithRecoveryKey(k)
                                if store.accountStatus?.vaultUnlocked == true {
                                    unlockKeyInput = ""
                                }
                            }
                        }
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(QuietPalette.inkPrimary)
                        .disabled(store.isAccountBusy)
                    }
                    .padding(.vertical, 4)
                } else {
                    Toggle(
                        isOn: Binding(
                            get: { status.syncPaused },
                            set: { paused in Task { await store.accountSetSyncPaused(paused) } }
                        )
                    ) {
                        Text("Pause Account Sync")
                            .font(.system(size: 15))
                            .foregroundStyle(QuietPalette.inkPrimary)
                    }
                    .tint(QuietPalette.toggleOn)

                    Toggle(
                        isOn: Binding(
                            get: { status.includeSecrets },
                            set: { include in Task { await store.accountSetIncludeSecrets(include) } }
                        )
                    ) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Include Storage Secrets")
                                .font(.system(size: 15))
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Text("Sync S3/R2 access keys into shared storage.")
                                .font(.system(size: 12))
                                .foregroundStyle(QuietPalette.inkMuted)
                        }
                    }
                    .tint(QuietPalette.toggleOn)

                    HStack {
                        Text("Synced Revisions")
                            .font(.system(size: 14))
                            .foregroundStyle(QuietPalette.inkPrimary)
                        Spacer()
                        Text("quiet r\(status.revision) · storage r\(status.secondaryRevisions["storage/default"] ?? 0)")
                            .font(.system(size: 13))
                            .monospacedDigit()
                            .foregroundStyle(QuietPalette.inkSecondary)
                    }

                    Button {
                        Task { await store.accountSyncNow() }
                    } label: {
                        HStack {
                            Label("Sync Account Now", systemImage: "arrow.triangle.2.circlepath")
                                .font(.system(size: 15))
                                .foregroundStyle(QuietPalette.inkPrimary)
                            Spacer()
                            if store.isAccountBusy || status.syncing {
                                ProgressView()
                                    .controlSize(.small)
                                    .tint(QuietPalette.inkSecondary)
                            }
                        }
                    }
                    .disabled(store.isAccountBusy || status.syncPaused)

                    if !status.sessions.isEmpty {
                        ForEach(status.sessions) { session in
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(session.deviceName.isEmpty ? session.deviceId : session.deviceName)
                                        .font(.system(size: 14))
                                        .foregroundStyle(QuietPalette.inkPrimary)
                                    Text(session.platform)
                                        .font(.system(size: 12))
                                        .foregroundStyle(QuietPalette.inkMuted)
                                }
                                Spacer()
                                if session.current {
                                    Text("This Device")
                                        .font(.system(size: 12))
                                        .foregroundStyle(QuietPalette.inkSecondary)
                                } else {
                                    Button("Revoke") {
                                        Task { await store.accountRevokeSession(session.id) }
                                    }
                                    .font(.system(size: 13))
                                    .foregroundStyle(QuietPalette.danger)
                                }
                            }
                        }
                    }
                }

                Button {
                    Task { await store.accountSignOut() }
                } label: {
                    Label("Sign Out", systemImage: "rectangle.portrait.and.arrow.right")
                        .font(.system(size: 15))
                        .foregroundStyle(QuietPalette.inkSecondary)
                }
                .disabled(store.isAccountBusy)
            }

            Button(role: .destructive) {
                Task { await store.accountDisconnectServer() }
            } label: {
                Label("Disconnect Server", systemImage: "link.badge.plus")
                    .font(.system(size: 15))
                    .foregroundStyle(QuietPalette.danger)
            }
            .disabled(store.isAccountBusy)

            if let err = store.accountError ?? (status.lastError.isEmpty ? nil : status.lastError) {
                Text(err)
                    .font(.system(size: 12.5))
                    .foregroundStyle(QuietPalette.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } header: {
            Text("Account")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(QuietPalette.inkSecondary)
                .textCase(nil)
                .id("account")
        }
        .listRowBackground(QuietPalette.bgElevated)
        .listRowSeparatorTint(QuietPalette.hairline)
    }
}
