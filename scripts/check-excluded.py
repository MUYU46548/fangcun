import io, os, re, sys
p = os.path.join("task-data", "已排除.md")
if not os.path.isfile(p):
    print("不存在：", p); sys.exit(1)
t = io.open(p, encoding="utf-8").read()
n = len(re.findall(r"^- 20\d\d-", t, re.M))
dated = len(re.findall(r"^- 2026-", t, re.M))
print("排除条目 %d 条（全部带日期：%d）" % (n, dated))
sys.exit(0 if n >= 5 and dated == n else 1)