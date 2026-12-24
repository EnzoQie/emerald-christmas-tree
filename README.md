# 翡翠星愿 · 专属好友 3D 圣诞树礼物版

单版本翡翠绿色 3D 粒子手势圣诞树，支持通过 `?friend=<好友名>` 为每位朋友定制专属拍立得照片与祝福贺卡，零构建、全离线本地依赖，可直接部署到 GitHub Pages / Vercel。

## 准备你的专属内容（只需两步）

### 1. 背景音乐（已内置免版权圣诞配乐，也可随时替换）
项目已内置一首免版权圣诞纯音乐（Kevin MacLeod — *We Wish You a Merry Christmas*，CC BY 4.0）：
```
assets/music/christmas-bgm.mp3
```
点击网页右上角「♪ 音乐」即可开关循环播放，同时触发所有星尘交互音效。如果你想换成自己的 MP3（例如 *Last Christmas*），直接把标准 `.mp3` 文件重命名为 `christmas-bgm.mp3` 覆盖替换即可。

### 2. 为每位朋友配置专属照片和祝福
1. 在 `assets/friends/<好友id>/` 放入你们的照片（例如 `assets/friends/alice/01.jpg`）。
2. 编辑 `src/friends.js`，在 `FRIENDS` 中新增一条配置（内含 `xiaoming` 示例）：
   - `brandTitle` / `brandSub`：左上角标题与副标题
   - `orbitWords`：星环展开时漂浮的 3D 中文词
   - `greeting`：全屏翡翠暖金祝福贺卡的主标题、副标题与 6 张漂浮徽章
   - `photos`：专属拍立得列表（`src` 路径 + `title` 配文；留空时自动回退内置 8 张冬日插画）
3. 部署上线后，把专属链接发给 TA：
   - 通用默认版：`https://你的域名/`
   - 专属好友版：`https://你的域名/?friend=xiaoming`

## 精简功能一览
- **7 秒「雪花召唤」开场**：发光立体雪花俯冲点水 → 螺旋攀升 → 绽放成 24,000 颗翡翠松针树（支持 `?intro=0` 跳过）
- **4 大核心手势**（本地离线 MediaPipe，摄像头画中画平时隐藏、点击「✋ 手势」后才显示）：
  - 🖐 张开手掌 → 展开璀璨星环并控视角
  - ✊ 握紧拳头 → 聚拢成圣诞树
  - 🤏 捏合手指 → 首次进入拍立得居中查看，松开再捏直接切下一张
  - ✌️ 比耶手势 → 打开专属翡翠暖金全屏祝福贺卡
- **保留工具**：`🎨 效果微调`、`✋ 手势`、`♪ 音乐`、`⬇ 存图`

## 本地预览与测试
```bash
python3 -m http.server 8777 --bind 127.0.0.1
node --test tests/gestures.test.mjs
```
