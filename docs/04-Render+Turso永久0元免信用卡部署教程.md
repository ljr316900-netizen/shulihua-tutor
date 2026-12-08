# Render + Turso 永久 0 元免信用卡部署教程（学生免梯子 + 重启不丢数据）

这套方案完全 **0 元免费、不需要外币信用卡**：
- **Render 免费云主机**（新加坡节点）：负责 24 小时运行网站并直连 Google Gemini，你的 3 个学生在国内用普通 Wi-Fi / 流量就能打开，**不需要梯子**；
- **Turso 免费云数据库**（5GB 永久免费）：负责永久保存学生档案、AI 转录错题、照片和语音，就算 Render 免费主机休眠重启，**数据一条不丢**！

---

## 第一步：30 秒申请永久免费的 Turso 云数据库

1. 打开 https://turso.tech → 点击 **Sign Up / Log in** → 选择 **Continue with GitHub** 直接登录（免信用卡）。
2. 登录后点击 **Create Database**：
   - 数据库名字随便填英文（比如 `shulihua`）；
   - 区域（Location）选 **Tokyo (`nrt`)** 或 **Singapore (`sin`)**；
   - 点创建。
3. 进入新建好的数据库页面，复制下面两个东西记在记事本里：
   - **Database URL**：形如 `libsql://shulihua-你的名字.turso.io`（这就是 `TURSO_DATABASE_URL`）；
   - 点击 **Create Token**（选 **Never expire / 长期有效**，权限默认 Read & Write）→ 复制生成的一长串字母数字（这就是 `TURSO_AUTH_TOKEN`）。

---

## 第二步：在 Render 一键部署（已内置蓝图 `render.yaml`）

1. 打开 https://dashboard.render.com → 选择 **GitHub** 登录。
2. 点击页面顶部或右上角的 **New +** → 选择 **Blueprint**（注意选 Blueprint，系统会自动读取我们写好的 `render.yaml`！）。
3. 在仓库列表找到并连接 **`ljr316900-netizen/shulihua-tutor`**。
4. 页面会弹出环境变量填空框，把下面 3 项粘贴进去（其余已自动填好）：
   - **`GEMINI_API_KEY`**：填入你的 Gemini API 密钥（之前配置的那串 `AQ.` 开头的密钥）
   - **`TURSO_DATABASE_URL`**：填入第一步复制的 `libsql://...` 地址
   - **`TURSO_AUTH_TOKEN`**：填入第一步生成的 Token
   *(想改教师初始密码也可以顺手把 `TEACHER_PIN` 从 `8888` 改成你喜欢的数字)*
5. 点击底部的 **Apply / Deploy**！等大约 2～4 分钟构建完成变成绿色 **Live**，页面上方就会出现你的永久免费公网网址（例如 `https://shulihua-tutor.onrender.com`）。

---

## 第三步：核对激活并把本机学生 `jjx` 迁到云端

1. 点开你的 Render 公网网址，用教师口令登录，看顶部副标题如果显示 **`☁️ 云端 Turso 持久化`**，说明云数据库已彻底连通，以后绝不丢数据！
2. **把本地学生迁到云端**：
   - 在自己电脑双击 [启动私教系统.bat](file:///C:/Users/Mr%20JR/Desktop/数理化/启动私教系统.bat) → 登录教师端 → 【⚙️ 设置与备份】 → 点 **「⬇️ 导出全量 JSON 备份文件」**；
   - 打开你的 **Render 云端网址** → 登录教师端 → 【⚙️ 设置与备份】 → 上传刚才那个 `.json` 文件一键恢复，学生 `S01 (jjx)` 和题库就全部同步到云端了！
3. 把云端教师端首页的 **HTTPS 二维码**发给 3 个学生，手机扫码并点“添加到主屏幕”，从此你的电脑随便关机！

---

## 补充小技巧：解决 Render 免费版 15 分钟休眠

Render 免费版如果连续 15 分钟没人访问会自动休眠（下次点开需要等 20～40 秒唤醒）。
如果你希望学生随时秒开不等待，可以在网上找任意免费的网页定时拨测工具（如 **Cron-job.org** 或 **UptimeRobot**，都有免费版）：
- 添加一个每 **10 分钟** 访问一次 `https://你的Render网址/api/health` 的定时任务，就能让服务器白天一直保持唤醒状态！
