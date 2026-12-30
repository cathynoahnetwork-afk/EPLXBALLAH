# 英超同学会网站：上线教学

这个文件夹是完整的网站：前台、后台、资料库程序都在里面。照顺序做就可以。

## 从 Vercel 搬到 Hostinger（网站已经上线的话，看这一段就好）

1. **更新代码**：解压 zip，把里面全部东西拖进原本的 GitHub repository 覆盖 → **Commit changes**。最外层要看得到 `server.js`。
2. **抄资料库地址**：Vercel → **Storage** → 选资料库 → **Open in Neon** → **Connect** → 复制 `postgresql://` 开头那一串。
3. **在 Hostinger 建网站**：**Websites** → 你的配套旁边 **Add website** → **I need a new site** → **Web app** → **Continue with temporary domain** → **Connect with GitHub** → 选 repository。
4. **Build settings**：Framework 选 **Other**、Node version 选 **22.x**、Build command 选 **None**、Output directory 留空、**Entry file 填 `server.js`**。
5. **Environment variables**：`DATABASE_URL`、`ADMIN_PASSWORD`、`MC_CUSTOMER_ID`、`MC_KEY`，然后 **Deploy**。
6. **测试**：打开临时网址，登录、收短信、答题、后台各试一次。
7. **接域名**：**Websites** → 这个网站 → **Connect domain** → 选买好的域名。
8. Hostinger 的 **CDN 保持开启**，防刷短信要靠它认出访客的 IP。
9. 新网址跑顺之后，到 Vercel **断开网站**就好。**不要删 Vercel 的 Storage，也不要 uninstall Neon**，不然用户资料会不见。

## A. 把网站放上去（第一次）

1. **解压**这个 zip。打开解压后的文件夹，里面有 `api`、`lib`、`public` 三个文件夹，还有 `server.js`、`package.json`、`package-lock.json`、`vercel.json`、`README.md`。
2. 到 **GitHub** 开一个新的 repository：右上角 **+** → **New repository** → 名字填 `epl-classmate` → 选 **Private** → **Create repository**。
3. 在新页面点 **uploading an existing file**。把第 1 步看到的所有东西**全选，一起拖进去**，等全部上传完，按 **Commit changes**。
   （要拖里面的东西，不要拖外面那个大文件夹。）
4. 到 **Vercel**：**Add New… → Project** → 选 `epl-classmate` → **Import** → 什么都不用改，直接按 **Deploy**。
5. 部署完先不要管画面写「网站还差一步」，那是因为还没接资料库。

## B. 接资料库

1. 打开 https://vercel.com/marketplace/neon → **Install** → **Create New Neon Account** → **Continue**。
2. **Choose Team**：选放这个网站的 team → **Continue**。
3. **Configuration and Plan**：Region 选 **Singapore**（之后不能改）；**Auth 关掉**；Realtime 不用开；Plan 选 **Free** → **Continue**。
4. **Confirmation**：名字可以填 `epl-classmate-db` → **Create** → **Continue**。
5. **Connect a Project**：选这个网站的 project；Connection Name **留空**；不要勾 Create database branch → **Connect**。
6. 它会自动加好 `DATABASE_URL`，不用自己填。

## C. 设后台密码

1. 在 Vercel 打开这个 project，左边选 **Environment Variables**。
2. Name 填 `ADMIN_PASSWORD`，Value 填你自己想的密码（**至少 10 个字**，不要跟别的地方一样）→ **Save**。
3. 到 **Deployments** → 最上面那一个右边的 **⋯** → **Redeploy**。每次改 Environment Variables 之后都要这样做一次才会生效。
4. 打开 `你的网址/admin.html`，用刚才的密码登录。

资料表会在第一次打开网站时自动建好。

## D. 先自己测试（不用短信）

还没接短信时，网站是**测试模式**：在登录页输入手机号码后，验证码会显示在后台「总览」。
用自己的号码走一遍：注册 → 答题 → 留言 → 改头像。

## E. 接短信验证码

三选一，填好就会自动切换：

| 服务商 | 要填的 Environment Variables |
|---|---|
| Message Central（建议） | `MC_CUSTOMER_ID`、`MC_KEY`（或 `MC_TOKEN`） |
| MoceanAPI（马来西亚公司） | `MOCEAN_TOKEN`、`MOCEAN_BRAND` |
| Twilio Verify | `TWILIO_ACCOUNT_SID`、`TWILIO_AUTH_TOKEN`、`TWILIO_VERIFY_SID` |

Message Central 的做法：

1. 到 https://console.messagecentral.com/onboarding/signup 注册。
2. 登录后，打开 **Developer Guide → API Credentials**，复制 **Customer ID** 和 **key**。
3. 回 Vercel 的 Environment Variables 加两条：`MC_CUSTOMER_ID`、`MC_KEY`，再 Redeploy。
   （那一页没有 key 的话，改加 `MC_TOKEN`，填 `eyJ` 开头的 authToken。后台「设置」会显示它有效到哪一天，到期前要换新的。）
4. 用自己的手机登录一次，确认收到短信。
5. 第一次充值之后，在它的后台把 brand name 改成 `EPL Classmate`。

这些密码和 key 只填在 Vercel，不要写进文件、不要贴到聊天里。

### 开放新加坡号码

后台「设置」→「短信」→ 勾 **新加坡 +65** → 保存。开放前先用一个新加坡号码测试，确认短信收得到，而且发送者不是「Likely-SCAM」。

## F. 开放前的检查

- 后台「设置」：填公司名称和注册号、联络邮箱。
- 后台「每周功课」：改好题目和截止时间，按「公布给球迷」。
- 后台「话题和留言」「活动」「首页对白」：换成当周内容。话题图和活动图最佳尺寸是 1200 × 820 像素。
- 后台「总览」的检查清单全部打勾。

## 每周要做的事（都在后台「每周功课」）

1. **出新一轮题目** → 保存并公布。截止时间 = 该轮第一场的开赛时间。
2. 截止后，比赛踢完就**填赛果**。连胜和排行榜会马上更新。
3. **开始抽奖**：系统随机抽 10 位和 10 位候补。
4. **通知得奖者**：他们打开网站会看到「恭喜中奖」和领奖链接。
5. 对方来领奖：按**已核实**，发出后按**已发奖**。72 小时没联系就按**放弃**，候补会自动递补。
6. 周五节目后**在网站公布名单**。

比赛延期太久，可以把那题**作废**。没填赛果的题目会让后面的连胜停着等。

## 常见问题

- **收不到短信**：看后台「总览」有没有红色的短信出错提示，通常是余额不足或 key 填错，提示会写出你填的是哪一种东西。
- **忘记后台密码**：在主机（Hostinger 或 Vercel）的 Environment Variables 改 `ADMIN_PASSWORD`，再重新部署。
- **之后更新网站**：把新 zip 解压，全部拖进同一个 GitHub repository 覆盖，主机会自动更新。用户资料在资料库里，不会不见。
