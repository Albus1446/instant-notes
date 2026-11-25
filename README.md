# Instant Notes

一键调起 iPhone 摄像头拍照（连续互通相机），**或直接复制粘贴 / 拖入本地图片与截图**，图片自动保存到**当前编辑文件所在的文件夹**，并在 Markdown 光标处插入适合思维导图（如 Markmap）渲染的相对路径图片链接；HEIC/HEIF 自动转换为 JPEG（保留 EXIF、GPS、方向信息）。

```markdown
- ![IMG_20261125_135226](IMG_20261125_135226.jpg)
```

## 用法

| 方式 | 说明 |
| --- | --- |
| **`⌘V`**（在 Markdown 文件中） | 访达中 `⌘C` 复制的任意图片文件（支持多选）或剪贴板截图，自动复制到当前 `.md` 文件夹并插入图片链接；普通文本自动回退原生粘贴 |
| **`⌘⌥V`** / 编辑器右键 →「粘贴图片到当前文件夹」 | 强制粘贴剪贴板图片或本地图片路径 |
| **按住 `Shift` 拖入图片** | 从访达或资源管理器直接拖进 Markdown，自动复制并插入链接 |
| **`⌘⌥P`** / 编辑器右上角 📷 按钮 | 用 iPhone 拍照（连续互通相机） |
| 资源管理器右键 →「用 iPhone 拍照」 | 保存到右键的那个文件夹 |
| 命令面板 →「用 iPhone 立即拍照（网络摄像头模式）」 | 不碰手机，直接用 iPhone 镜头拍一张 |
| 资源管理器右键 `.heic` →「HEIC 转 JPEG」 | 转换已有文件 |

### 思维导图渲染适配细节
- **原生 Swift 读取剪贴板**：复用 `IPhoneCapture.app` 原生辅助程序读取 macOS `NSPasteboard`（毫秒级响应），直接拿访达复制的真实原图路径，不会贴成模糊图标或纯文件名。
- **智能 `- ` 列表前缀**（`instantNotes.listItemMode: "smart"`）：当前行已有 `- ` 绝不重复添加；在标题/列表下方或思维导图空行插入时自动补 `- `；多图粘贴自动保持缩进对齐。
- **防重复、防覆盖与兼容**：同目录或同内容（SHA-256）图片自动复用；同名不同图自动加 `_1`、`_2`；自动清理文件名中的空格/括号，并将 `.heic`/`.heif` 转为 JPEG。

## 要求

- macOS 14+（iPhone 拍照需要同一 Apple ID、Wi-Fi 和蓝牙开启连续互通相机；网络摄像头模式需 iPhone 锁屏并授予摄像头权限）

## 设置

在 VS Code / Cursor 设置中搜索 `instantNotes`：

- **通用与拍照**：`deviceName`、`jpegQuality`、`keepOriginalHeic`、`fileNamePattern`（`${date}` `${time}` `${fileBasename}`）、`subfolder`、`insertMarkdownLink`、`timeoutSeconds`
- **粘贴与思维导图**：`interceptPaste`、`listItemMode`（`smart`/`always`/`never`）、`insertFormat`（`markdown`/`html`）、`imageWidth`、`sanitizeFilename`、`deduplicate`、`convertPastedHeic`

## 编译与打包

```bash
npm run build-native   # 编译原生 bin/IPhoneCapture.app
npm test               # 运行单元测试
npm run package-local  # 零 npm 依赖本地打包 .vsix（或 npm run package 使用 vsce）
```
