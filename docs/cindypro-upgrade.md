# CindyPro 跟进官方版本

最新合并位置见 [UPSTREAM.md](../UPSTREAM.md)。远端 `main` 只保存代码快照，官方合并历史保留在本地定制分支。推送快照时，以远端当前提交为唯一父提交，使用已核对的定制分支文件树。

## 重新克隆后恢复合并基准

在干净的 `main` 上新建本地升级分支。仅在确认快照已包含记录的官方提交时执行以下步骤。下面的合并保留当前文件，只在本地建立共同祖先。随后从下文的 `git merge --no-ff --no-commit upstream/main` 继续。

```powershell
git switch -c cindypro/next
git remote add -t main upstream https://github.com/makecindy/cindy.git
git fetch --no-tags --filter=blob:none upstream main
$base = (Get-Content -Raw config/cindypro-upstream.json | ConvertFrom-Json).commit
git merge-base --is-ancestor $base upstream/main
if ($LASTEXITCODE -ne 0) { throw '请核对官方合并基准' }
git merge -s ours --allow-unrelated-histories --no-ff --signoff -m "Record Cindy upstream baseline $base" $base
```

## 已有本地合并历史

从最近一次验证过的定制分支继续升级。本次分支是 `cindypro/official-261218`，升级前的回退点是 `cindypro/before-261218`。原工作目录可以继续使用。下面的示例在主检出目录执行，新分支和目录名每次换一个。

```powershell
git worktree add -b cindypro/next .cindy-worktrees/pro-next cindypro/official-261218
Set-Location -LiteralPath .cindy-worktrees/pro-next
git fetch --no-tags --filter=blob:none upstream main
git merge --no-ff --no-commit upstream/main
```

本地已配置 `upstream`。新克隆可先运行 `git remote add -t main upstream https://github.com/makecindy/cindy.git`。需要固定某一版时，把合并命令中的 `upstream/main` 换成已抓取的官方提交号。抓取失败时停止，合并有冲突时逐个处理并用 `git add` 暂存。合并尚未提交时可用 `git merge --abort` 放弃这次升级。

保留独立应用标识、数据目录、手动更新和供应商请求头确认逻辑。把官方新增的工作流移至 `.github/disabled/workflows/`，仅保留手动构建 CindyPro 的工作流。核对本次受影响的定制功能，历史导入仅用临时库验证。

```powershell
node scripts/cindypro-upstream.mjs
git add -- config/cindypro-upstream.json UPSTREAM.md
git diff --cached --stat
git commit -s -m "Merge official Cindy into CindyPro and refresh the displayed version"
```

版本脚本从合入的官方提交沿第一父链查找最近的版本标签。执行成功后再提交。侧栏和关于页只显示版本号，例如 `0.1.191-beta`。完整提交号保存在版本文件中，应用内更新判断仍使用原有打包版本。
