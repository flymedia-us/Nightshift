import SafariServices
import SwiftUI

struct ContentView: View {
    @StateObject private var model = ExtensionSettingsModel()

    var body: some View {
        VStack(spacing: 24) {
            Image(systemName: "moon.stars.fill")
                .font(.system(size: 64, weight: .medium))
                .symbolRenderingMode(.hierarchical)
                .foregroundStyle(.indigo)
                .accessibilityHidden(true)

            VStack(spacing: 8) {
                Text("Nightshift")
                    .font(.largeTitle.bold())

                Text("在 Safari 工具栏中随时决定网站是否使用 Nightshift 深色外观。")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)

                Text("需要 Safari 18.6 或更高版本。请在你使用的每个 Safari 配置中分别启用 Nightshift；外观偏好与网站设置都按配置单独保存。")
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: 390)
            }

            VStack(alignment: .leading, spacing: 10) {
                Label("“始终浅色”不改动网站外观。", systemImage: "sun.max")
                Label("“始终深色”始终应用 Nightshift。", systemImage: "moon")
                Label("“跟随系统”跟随 Mac 的外观设置。", systemImage: "circle.lefthalf.filled")
            }
            .font(.callout)

            Label(
                "网站访问权限仅用于应用你选择的外观。Nightshift 不会把你的浏览数据发送到任何地方。",
                systemImage: "hand.raised.fill"
            )
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: 390, alignment: .leading)

            if Bundle.main.object(forInfoDictionaryKey: "NightshiftUnsignedBeta") as? Bool == true {
                Text("每次重启 Safari 后，请在 Safari 设置 → 开发者 中开启“允许未签名的扩展”。如果 Nightshift 没有出现，请运行本测试版附带的注册修复脚本，然后点击下方按钮打开扩展设置。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 390)
            }

            Button("打开 Safari 扩展设置") {
                model.openSafariExtensionSettings()
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
        }
        .padding(36)
        .alert("无法打开 Safari 设置", isPresented: $model.isShowingError) {
            Button("好", role: .cancel) {}
        } message: {
            Text(model.errorMessage)
        }
    }
}

@MainActor
private final class ExtensionSettingsModel: ObservableObject {
    private static let extensionIdentifier = "com.FlyMedia.Nightshift.Extension"

    @Published var isShowingError = false
    @Published var errorMessage = "发生未知错误。"

    func openSafariExtensionSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: Self.extensionIdentifier) { [weak self] error in
            guard let message = error?.localizedDescription else { return }

            Task { @MainActor in
                self?.errorMessage = message
                self?.isShowingError = true
            }
        }
    }
}
