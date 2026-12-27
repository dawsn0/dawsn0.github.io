# Dawson's Blog

基于 **Astro 5 + Tailwind CSS v4 + TypeScript** 构建的个人博客，融合书卷气双栏排版与四大内容分区：

- **Posts (`/`)**：长篇随笔、周记月报与阶段复盘，内置阅读时长、双主题代码高亮、图片灯箱与浮动目录（TOC）。
- **Memos (`/memos`)**：即时感受与日常切片时间轴，由**即刻（Jike）日常原创动态自动增量同步**（亦支持本地 Markdown），支持多图画廊与播客/网页外链分享卡片。
- **Context (`/context`)**：按年份整理的书影音播客游（`All / Book / Movie / TV / Music / Podcast / Game / Performance`）封面评分墙，支持同步自 NeoDB 与本地记录。
- **Archive (`/archive`)**：全站时间线与年度活动热力图，汇总 Posts、Memos 与 Context 的全部记录。

---

## 日常写作与维护指南

### 1. 用即刻发帖同步 Memos (Jike -> Memos)

1. **配置即刻账号**：打开 `src/site.config.ts`，在 `SITE.jike.userId` 中填入你的即刻个人主页链接（如 `https://web.okjike.com/u/<你的UUID>`）或直接填 User ID：
   - 主通道直接解析即刻移动端公开页（`m.okjike.com/users/<uid>`）的 `__NEXT_DATA__`，自动筛选**原创动态**（跳过转发），并将圈子名与 `#话题` 转为标签、多图转为画廊、外链/小宇宙单集转为分享卡片。
   - 如需为 GitHub Actions 海外节点配置兜底源，可在 `SITE.jike.rssUrl`（或仓库 Actions Variables `JIKE_RSS_URL`）中填入 RSSHub 订阅地址（`/jike/user/<uid>`）。
2. **自动增量同步**：GitHub Actions 每 3 小时定时巡检一次（也支持在 Actions 页面点击 `Run workflow` 立即同步）；发现新动态时会自动增量合并进 `src/data/jike-memos.json` 回写至 `source` 分支并重新部署站点，永久保留超过即刻公开页单次 20 条上限的历史动态。
3. **删帖与隐藏**：近期在即刻删除或设为私密的动态会在下次同步时自动移除；更早期的历史同步动态如需隐藏，只需将其 ID 加入 `SITE.jike.hiddenIds`。

### 2. 使用 Pages CMS 网页后台写作（推荐）

仓库根目录已配置 `.pages.yml`，可直接通过 [Pages CMS](https://app.pagescms.org) 在线可视化编辑：

1. 用 GitHub 登录 `https://app.pagescms.org`，授权并打开 `dawsn0/dawsn0.github.io` 仓库。
2. 分支选择 **`source`**。
3. 即可在左侧栏直接新建/编辑 **Posts**、**About**（`src/content/pages/about.md`）、**Memos** 与 **Context**；上传的图片自动存入 `public/images/uploads`。
4. 点击 **Save** 后自动提交至 `source` 分支并触发 GitHub Actions 构建上线。

### 3. 本地新建内容

```bash
# 新建一篇 Post -> src/content/posts/<slug>/index.md（配图可直接放在同目录下用 ./xxx.jpg 引用）
npm run new:post "Post Title"

# 新建一条 Context 记录 -> src/content/context/<slug>.md
npm run new:context "Book or Movie Title"

# 新建一条 Podcast Context 记录 -> src/content/context/<slug>.md
npm run new:podcast "Episode Title" "Show Name"

# 新建一条本地 Memo -> src/content/memos/<timestamp>.md
npm run new:memo
```

### 4. 本地开发与构建

```bash
# 启动本地热更新预览 (http://localhost:4321)
npm run dev

# 手动从即刻同步并增量更新 src/data/jike-memos.json
npm run sync:memos

# 运行即刻解析器、转发过滤与增量合并自检测试
node scripts/sync-memos.mjs --dry-run

# 类型与内容集合校验
npm run check

# 构建静态站点至 ./dist
npm run build
```

### 5. 个性化配置

站点名称、作者昵称、座右铭、邮箱（`dong2172go@gmail.com`）、即刻同步配置、首页简介文案及媒体类型名称均集中存放在 `src/site.config.ts` 中，修改后推送到 `source` 分支即可自动部署上线。

---

## 版权与致谢

- **模板来源与开源协议**：本站页面布局与视觉风格参考并修改自 [LynkXu](https://lynkxu.com/) 的开源项目 [LynkXu/lynkxu.github.io](https://github.com/LynkXu/lynkxu.github.io)，原项目基于 [CC BY 4.0（知识共享署名 4.0 国际许可协议）](https://creativecommons.org/licenses/by/4.0/deed.zh-hans) 开源。
- **修改说明**：在保留双栏书卷排版风格的基础上，重构了页面结构与配色变量，移除了原项目中的 Mastodon / Strava / Guestbook / Sports / Travel 等模块，改为面向本人的 `Posts / Memos / Context / Archive / About` 分区，并新增了即刻（Jike）与 NeoDB 同步脚本及站点本地搜索等功能。
- **个人内容版权**：本站所有原创 Posts、Memos 与摄影图片版权归作者 `dawson` 所有，不代表原作者对本站内容的背书。
