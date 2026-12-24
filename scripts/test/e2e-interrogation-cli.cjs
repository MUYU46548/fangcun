#!/usr/bin/env node
/**
 * 拷问系统 · CLI done 入口（2026-12-21 · 第二刀）
 *
 * 钉住：
 *   ① 没 accepted 回合（假证据/无证据）走 tegula done 被拒、卡状态不动；
 *   ② 有真实证据并通过同一套拷问闸 → 放行、卡落待验收、回合记录里是 accepted；
 *   ③ --force 也绕不过拷问闸；
 *   ④ CLI 不再复制第二套判据执行器：Python 通过 desktop/dist/cli/interrogation-gate.js 调同一闸。
 * 运行：node scripts/test/e2e-interrogation-cli.cjs（先 npm run build）
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-cli-'))
const ROOT = path.join(TMP, 'data-root')
const TD = path.join(ROOT, 'task-data')
const REPO_PROBE = path.join(TMP, 'project-repo')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.mkdirSync(path.join(REPO_PROBE, 'reports'), { recursive: true })
fs.writeFileSync(path.join(REPO_PROBE, 'reports', 'ok.md'), 'ok\n', 'utf-8')
spawnSync('git', ['init', '-q'], { cwd: REPO_PROBE })
spawnSync('git', ['add', '.'], { cwd: REPO_PROBE })
spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', 'commit', '-q', '-m', 'init'], { cwd: REPO_PROBE })
fs.writeFileSync(path.join(ROOT, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: ' + JSON.stringify(REPO_PROBE.replace(/\\/g, '/')) + '\nreleased: []\n', 'utf-8')

const DRIVER = `
import json, os, sys, io, contextlib
REPO = ${JSON.stringify(REPO)}
ROOT = ${JSON.stringify(ROOT)}
TD = ${JSON.stringify(TD)}
sys.path.insert(0, REPO)
import tegula.core as core
import tegula.cli as cli

cli.TASK_DIR = core.TASK_DIR = TD
cli.REGISTRY_PATH = core.REGISTRY_PATH = os.path.join(ROOT, 'registry.yaml')
for mod in (core, cli):
    mod.ACTIVITY_LOG = os.path.join(TD, '.activity.log')
    if hasattr(mod, 'AGENT_RUNS_LOG'):
        mod.AGENT_RUNS_LOG = os.path.join(TD, '.agent-runs.jsonl')

IQ = '\\n'.join([
    '## 开工拷问',
    '- 证据：reports/ok.md 与 scripts/test/e2e-interrogation-cli.cjs',
    '- 最小改动：只改 CLI done 与夹具有关文件；不改界面',
    '- 完成判据：cmd: node scripts/test/e2e-interrogation-cli.cjs',
    '- 反例：如果没 accepted 回合也能 done 进待验收，绕过口就还在',
    '- 替代方案：在 Python 里重写一套证据执行器（两套审计，不选）',
    '- 抄源：task-data/抄源/fangcun-base.md 的 S-01（IBIS 三层结构）',
])
def card(id):
    return '\\n'.join([
        '---', 'id: ' + id, '标题: 夹具 ' + id, '项目: [fangcun-base]', '状态: 进行中',
        '创建: 1000', '更新: 1000', '---', '## 方案', '- [ ] 做点事', IQ, '## 结果记录',
    ])
for id in ('cli-bad', 'cli-force', 'cli-good'):
    with open(os.path.join(TD, id + '.md'), 'w', encoding='utf-8') as f:
        f.write(card(id))

class A: pass
def run(id, result='', evidence='', force=False):
    a = A()
    a.id = id
    a.__dict__['结果'] = result
    a.__dict__['证据'] = evidence
    a.__dict__['成本'] = ''
    a.expected_mtime = None
    if force:
        a.force = True
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        cli.cmd_done(a)
    return buf.getvalue()

def status_of(id):
    txt = open(os.path.join(TD, id + '.md'), encoding='utf-8').read()
    for line in txt.splitlines():
        if line.startswith('状态:'):
            return line.split(':', 1)[1].strip()
    return '(none)'

out = []
def check(name, cond, detail=''):
    out.append({'name': name, 'pass': bool(cond), 'detail': str(detail)[:500]})

# ① 没有真实证据（旧 closure_check 认路径串，但拷问闸真核文件）→ 拒
o1 = run('cli-bad', result='改了什么', evidence='reports/no-such-file.md')
check('★★ 假证据走 tegula done → 被拷问闸拒', '拒绝' in o1 and status_of('cli-bad') == '进行中', o1)
check('★★ 拒因点名假证据（不是只说没证据）', 'no-such-file.md' in o1, o1)

# ② --force 不能绕新闸（卡没有结果记录）
o2 = run('cli-force', force=True)
check('★★ --force 也绕不过拷问闸', '拒绝' in o2 and status_of('cli-force') == '进行中', o2)

# ③ 真实证据 → 同一套闸放行
o3 = run('cli-good', result='三项复查完毕', evidence='reports/ok.md')
check('★★ 真实证据走 tegula done → 放行', '已回写结果并置为待验收' in o3 and status_of('cli-good') == '待验收', o3)
store_p = os.path.join(TD, '拷问', 'fangcun-base.json')
check('★★ 落了同一份拷问回合记录', os.path.isfile(store_p), store_p)
if os.path.isfile(store_p):
    try:
        st = json.load(open(store_p, encoding='utf-8'))
        good = [r for r in st.get('rounds', []) if r.get('target') == 'card:cli-good']
        check('★★ 该卡的回合状态=accepted', bool(good) and good[-1].get('status') == 'accepted' and good[-1].get('verdict') == 'accepted', json.dumps(good[-1:], ensure_ascii=False))
        check('★★ 回合里有真实证据核验结果', any(v.get('key') == 'file:reports/ok.md' and v.get('state') == 'pass' for v in (good[-1].get('verifications') or [])), json.dumps(good[-1:], ensure_ascii=False))
    except Exception as e:
        check('★★ 回合记录能解析', False, str(e))

print(json.dumps(out, ensure_ascii=False))
`
const driverPath = path.join(TMP, 'driver.py')
fs.writeFileSync(driverPath, DRIVER, 'utf-8')
const r = spawnSync('python', [driverPath], { encoding: 'utf-8', timeout: 120000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
if (r.error) { console.error('spawn failed: ' + r.error.message); process.exit(1) }
let rows
try {
  const text = String(r.stdout || '').replace(/^\uFEFF/, '').trim()
  rows = JSON.parse(text)
} catch (e) {
  console.error('驱动没有输出可解析 JSON：\nSTDOUT:\n' + r.stdout + '\nSTDERR:\n' + r.stderr); process.exit(1)
}
let pass = 0, fail = 0
for (const row of rows) {
  if (row.pass) { pass++; console.log('PASS  ' + row.name) }
  else { fail++; console.log('FAIL  ' + row.name + '  → ' + row.detail) }
}

// ④ 源码守卫：CLI 接的是同一闸，不是 Python 第二套
const pySrc = fs.readFileSync(path.join(REPO, 'tegula', 'cli.py'), 'utf8')
const helperSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'cli', 'interrogation-gate.ts'), 'utf8')
const doneSrc = pySrc.slice(pySrc.indexOf('def cmd_done'), pySrc.indexOf('def cmd_accept'))
function checkStatic(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + '  → ' + detail) }
}
checkStatic('★★ cmd_done 在写盘前调 _interrogation_gate_cli',
  /_ig = _interrogation_gate_cli\(/.test(doneSrc) && doneSrc.indexOf('_interrogation_gate_cli(') < doneSrc.indexOf('write_task_file(fn, d)'))
checkStatic('★★ CLI 桥调用同一 closureInterrogationGate（不写第二套核验）',
  /closureInterrogationGate\(/.test(helperSrc) && !/verifyPlanningEvidenceKey|runCriterionSync|subprocess\.run\(\[node/.test(pySrc))

// ⑤ 一致性：CLI 放行的卡，MCP 状态口读同一份回合同样是 accepted；CLI 拒的卡 MCP 也看到未通过
{
  const CONSISTENT = `
const tools = require(${JSON.stringify(path.join(REPO, 'desktop', 'dist', 'main', 'mcp', 'tools.js'))})
const data = require(${JSON.stringify(path.join(REPO, 'desktop', 'dist', 'main', 'data', 'index.js'))})
data.setDataDir(${JSON.stringify(ROOT)})
const call = (name, args) => {
  const r = tools.handleMCPToolCall(name, args || {})
  let body = null
  try { body = JSON.parse(r.content[0].text) } catch {}
  return { isError: !!r.isError, body }
}
const good = call('interrogation_round_state', { id: 'cli-good' })
const bad = call('interrogation_round_state', { id: 'cli-bad' })
const move = call('move_status', { id: 'cli-good', status: '待验收' })
console.log(JSON.stringify({
  goodAccepted: good.body && good.body.accepted === true,
  badNotAccepted: bad.body && bad.body.exists === true && bad.body.accepted === false && Number(bad.body.blocking || 0) > 0,
  goodStillMoves: move.isError === false && move.body && move.body.ok === true,
}))
`
  const cr = spawnSync(process.execPath, ['-e', CONSISTENT], { encoding: 'utf-8', timeout: 60000 })
  let got = null
  try { got = JSON.parse(String(cr.stdout || '').replace(/^\uFEFF/, '').trim()) } catch { got = null }
  checkStatic('★★ CLI 与 MCP 读同一份回合记录，结论一致（cli-good accepted / cli-bad 未通过）',
    !!got && got.goodAccepted === true && got.badNotAccepted === true && got.goodStillMoves === true,
    JSON.stringify(got) + ' stderr=' + String(cr.stderr || '').slice(0, 200))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
