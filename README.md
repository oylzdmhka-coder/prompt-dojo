# Prompt Dojo · 提示词道场

零外部依赖的提示词训练工作台，涵盖 **网页开发、AI 生图、AI 生视频、编辑与写作** 四大领域。支持本地双击打开、GitHub Pages 公网托管，以及与考公平台相同的 **GitHub Private Gist Token 多端自动同步**。

## 部署到 GitHub Pages

1. 在 GitHub 新建空仓库 `prompt-dojo`（`https://github.com/oylzdmhka-coder/prompt-dojo`）。
2. 推送本地仓库：
   ```bash
   cd /Users/oylzdmhka/.gemini/antigravity/scratch/prompt-dojo
   git push -u origin main
   ```
3. 打开仓库 **Settings → Pages**：
   - Source 选择 `Deploy from a branch`
   - Branch 选择 `main`，Folder 选择 `/ (root)`，保存即可。
4. 访问：`https://oylzdmhka-coder.github.io/prompt-dojo/`

## 开启多端同步（可复用考公平台的 Token）

1. 点击右上角「未配置云同步」。
2. 直接粘贴你之前给考公平台生成过的 **GitHub Personal Access Token（仅需 `gist` 权限）**，点击「连接并自动匹配云空间」。
3. 数据会独立保存在你的私有 Gist 文件 `prompt-dojo-sync.json` 中，与 `gongkao-study-sync.json` 互不干扰。
4. 在手机、iPad 或另一台电脑上打开同一网址并粘贴同一个 Token，即可自动同步草稿、批改记录与武器库模板。
