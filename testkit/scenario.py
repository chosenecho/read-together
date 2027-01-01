"""Run scenario files against a fresh local host (L3 scripted model, L4 real model)."""
import hashlib
import json
import re
import time
import traceback
from pathlib import Path

import yaml
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, expect, sync_playwright

from host import Host
from model import ModelServer

TURN_TIMEOUT = {'L3': 90, 'L4': 300}
FAILED_TURN = re.compile('本轮失败|This turn failed|请求失败')


class StepFailed(AssertionError):
    pass


class Unverified(Exception):
    pass


def check_zoom(kind, base, now):
    if kind == 'same' and now == base:
        return
    if kind == 'larger' and all(a > b for a, b in zip(now, base)):
        return
    raise StepFailed(f'expected zoom {kind}: {base} -> {now}')


def measured_zoom(page):
    # The fixture reading-demo.pdf has an A4 MediaBox in PDF points.
    button = page.locator('button[aria-label="缩放比例"]').first
    label = int(button.text_content().strip().removesuffix('%'))
    box = page.locator('canvas[aria-label^="PDF 第"]').first.bounding_box()
    if not box or abs(box['width'] / 595.2756 * 100 - label) > 0.6 or abs(box['height'] / 841.8898 * 100 - label) > 0.6:
        raise StepFailed(f'zoom label {label}% does not describe the rendered page {box}')
    return label, box['width'], box['height']


def validate_conditions(want):
    allowed = set(('system_counts each_offered initial_views tools no_tools offered allow_tool_errors '
                   'ui files unchanged live_reply_patterns reply_contains answer_page stable_view hidden_context zoom answer_markers user_counts no_send draft focused').split())
    if unknown := set(want) - allowed:
        raise StepFailed(f'unknown expectation: {sorted(unknown)}')


def load(folder, case=None, level=None):
    found = []
    required = {'L3': ['p01-open-page', 'p02-current-page', 'p02-explicit-pages', 'p03-bookmarks', 'p03-manual-before-ask', 'p03-narrow-panel', 'p03-view-controls', 'p04-bookmark-dialog', 'p04-bookmark-open', 'p04-bookmark-save-failure', 'p06-inline', 'p06-gap', 'p10-quote'], 'L4': ['reading-RD-01', 'reading-RD-02', 'reading-RD-03', 'reading-RD-03-inflight', 'reading-RD-04', 'reading-RD-05', 'reading-RD-06']}
    stems = {p.stem for p in folder.glob('*.yaml')}
    missing = {name for key, names in required.items() if not level or level == key
               for name in names if name not in stems}
    if missing:
        raise StepFailed(f'missing scenarios: {sorted(missing)}')
    for path in sorted(folder.glob('*.yaml')):
        data = yaml.safe_load(path.read_text(encoding='utf8'))
        data['file'] = path
        if data.get('level') not in ('L3', 'L4'):
            raise StepFailed(f'{path.name}: missing or invalid level')
        if path.stem in required['L4'] and data['level'] != 'L4':
            raise StepFailed(f'{path.name}: live scenario downgraded')
        if level and data['level'] != level:
            continue
        if case and case not in (data['id'], *data.get('covers', [])):
            continue
        if not data.get('steps'):
            raise StepFailed(f'{path.name}: missing steps')
        for step in data['steps']:
            validate_conditions(step.get('expect', {}))
            if data['level'] == 'L4' and ('script' in step or 'allowed_tools' in data):
                raise StepFailed(f'{path.name}: live acceptance must use the unmodified tool environment')
        found.append(data)
    return found


def subset(expected, actual):
    if isinstance(expected, dict):
        return isinstance(actual, dict) and all(k in actual and subset(v, actual[k]) for k, v in expected.items())
    return expected == actual


def match_in_order(expected, calls):
    def matches(want, call):
        return (call['name'] == want['name'] and subset(want.get('args', {}), call['args'])
                and all(piece in (call['result'] or '') for piece in want.get('result_contains', [])))

    position = 0
    for want in expected:
        while position < len(calls) and not matches(want, calls[position]):
            position += 1
        if position == len(calls):
            return want
        position += 1
    return None


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None


def file_problem(path, rule):
    if rule.get('exists', True) != path.exists():
        return f'exists={path.exists()}'
    try:
        text = path.read_text(encoding='utf8', errors='replace') if path.exists() else ''
    except (PermissionError, FileNotFoundError) as error:
        # Let the bounded file check retry while Windows replaces the bookmark file.
        return str(error)
    for piece in rule.get('contains', []):
        if piece not in text:
            return f'does not contain {piece!r}'
    for piece in rule.get('absent', []):
        if piece in text:
            return f'still contains {piece!r}'
    if 'bookmark' in rule:
        entries = json.loads(text)
        matches = [v for v in entries if subset(rule['bookmark'], v)]
        if len(matches) != 1:
            return 'expected one complete matching bookmark'
    if 'equals' in rule and text.replace('\r\n', '\n') != rule['equals']:
        return 'content differs from expected'
    return None


def role_locator(page, spec):
    exact = spec.get('exact', True)
    if 'label' in spec:
        return page.get_by_label(spec['label'], exact=exact)
    if 'text' in spec:
        return page.get_by_text(spec['text'], exact=exact)
    return page.get_by_role(spec['role'], name=spec['name'], exact=exact)


class Session:
    def __init__(self, cfg, level, scenario, out):
        self.cfg, self.level, self.scenario, self.out = cfg, level, scenario, out
        self.mode = 'scripted' if level == 'L3' else 'relay'

    def run(self):
        sc = self.scenario
        result = {'id': sc['id'], 'title': sc.get('title'), 'covers': sc.get('covers', []), 'level': self.level,
                  'mocked': self.mode == 'scripted', 'status': 'pass', 'reason': None, 'steps': [], 'pageerrors': []}
        result.update(host='DSH Web', dsh=self.cfg['runtime']['dsh'], preset=self.cfg.get('preset', 'standard'))
        if self.out.exists():
            # Retain previous runs and never reuse their profile or evidence.
            self.out = self.out.with_name(f'{self.out.name}-{time.time_ns()}')
        self.out.mkdir(parents=True, exist_ok=False)
        result['evidence'] = str(self.out)
        result['scenario_sha256'] = digest(sc['file'])
        model = ModelServer(self.cfg, self.mode)
        if self.mode == 'scripted' and 'allowed_tools' in sc and self.cfg.get('preset') == 'standard':
            model.allowed_tools = set(sc['allowed_tools'])
        host = Host(self.cfg, self.out / 'host', sc['plugins'], model.base_url, sc.get('fixtures', []))
        try:
            host.prepare()
            originals = {f: digest(host.work / f) for f in sc.get('fixtures', []) if f.lower().endswith('.pdf')}
            host.start()
            result['builds'] = host.builds
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                viewport = sc.get('viewport', {'width': 1440, 'height': 900})
                context = browser.new_context(locale=self.cfg['host']['locale'], viewport={
                    'width': int(viewport['width']), 'height': int(viewport['height'])
                })
                context.route('**/*', lambda r: r.continue_() if r.request.url.startswith('http://127.0.0.1:') or
                              r.request.url.startswith('data:') or r.request.url.startswith('blob:') else r.abort())
                page = context.new_page()
                page.on('pageerror', lambda e: result['pageerrors'].append(str(e)))
                try:
                    self._open(page, host)
                    for index, step in enumerate(sc['steps'], 1):
                        record = self._step(page, host, model, index, step)
                        for f, original in originals.items():
                            if not original or digest(host.work / f) != original:
                                record.update(status='fail', reason=f'PDF changed or missing: {f}')
                        result['steps'].append(record)
                        if record['status'] == 'fail':
                            result['status'], result['reason'] = 'fail', f'step {index}: {record["reason"]}'
                            break
                finally:
                    browser.close()
            if result['status'] == 'pass' and result['pageerrors']:
                result['status'], result['reason'] = 'fail', 'page errors: ' + result['pageerrors'][0][:300]
            if result['status'] == 'pass' and model.errors:
                result['status'], result['reason'] = 'fail', 'model server: ' + model.errors[0]
            skipped = [step['reason'] for step in result['steps'] if step['status'] == 'unverified']
            if result['status'] == 'pass' and skipped:
                result.update(status='unverified', reason=' / '.join(skipped))
        except Exception as error:
            result['status'], result['reason'] = 'fail', f'{type(error).__name__}: {error}'
            (self.out / 'error.txt').write_text(traceback.format_exc(), encoding='utf8')
        finally:
            host.stop()
            model.close()
        result.update(model.usage_report())
        result['models'] = sorted(model.models)
        result['model_errors'] = model.errors.copy()
        (self.out / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
        return result

    def _open(self, page, host):
        page.goto(host.url, wait_until='domcontentloaded')
        notice = page.get_by_role('button', name='继续', exact=True)
        workspace = page.get_by_role('button', name='选择工作区')
        deadline = time.monotonic() + self.cfg['host']['startup_seconds']
        while time.monotonic() < deadline:
            try:
                if notice.count() and notice.first.is_visible(timeout=500) and notice.first.is_enabled(timeout=500):
                    notice.first.click(timeout=2000)
            except PlaywrightTimeoutError:
                pass
            try:
                if workspace.count() and '默认工作区' in (workspace.first.inner_text(timeout=1000) or ''):
                    break
            except PlaywrightTimeoutError:
                pass
            page.wait_for_timeout(300)
        else:
            raise StepFailed('host page did not reach a session with the default workspace')
        self._select_preset(page)

    def _select_preset(self, page):
        preset = self.scenario.get('preset')
        if preset:
            page.get_by_role('button', name='标准模式').first.click()
            page.get_by_role('menuitem', name=re.compile(re.escape(preset))).first.click()
            expect(page.get_by_role('button', name=re.compile(re.escape(preset.split(' · ')[0])))).to_be_visible(timeout=5000)

    def _step(self, page, host, model, index, step):
        start = time.monotonic()
        self.selections = []
        agents_before = sum(bool(r['tools']) for r in model.snapshots.get(model.turn, []))
        record = {'index': index, 'say': step.get('say'), 'do': step.get('do'), 'status': 'pass', 'reason': None,
                  'tool_calls': []}
        expect_ = step.get('expect', {})
        before = {name: digest(host.work / name) for name in expect_.get('unchanged', [])}
        if self.level in step.get('skip', {}):
            record.update(status='unverified', reason=step['skip'][self.level], seconds=0)
            return record
        try:
            for action in step.get('before', []):
                self._do(page, host, action)
            if 'say' in step or step.get('send_draft'):
                model.begin_turn(step.get('script', []) if self.mode == 'scripted' else [],
                                 expect_.get('system_counts', {}), expect_.get('user_counts', {}))
                if step.get('hold_until_interrupt'):
                    model.interrupt_done.clear()
                self._say(
                    page,
                    host,
                    model,
                    step.get('say'),
                    step.get('interrupts', []),
                    int(step.get('wait_replies', 1)),
                )
                record['tool_calls'] = model.turn_calls()
                record['interrupts_completed'] = len(step.get('interrupts', []))
                if self.level == 'L4':
                    record['answer'] = model.last_reply
                record['requests'] = list(model.snapshots.get(model.turn, []))
            for action in step.get('do', []):
                self._do(page, host, action)
            if expect_.get('no_send'):
                page.wait_for_timeout(300)
                if sum(bool(r['tools']) for r in model.snapshots.get(model.turn, [])) != agents_before:
                    raise StepFailed('unexpected agent request before explicit send')
            self._check(page, host, model, record, expect_, before)
        except Unverified as error:
            record.update(status='unverified', reason=str(error), tool_calls=model.turn_calls())
        except StepFailed as error:
            record['status'], record['reason'] = 'fail', str(error)
        except Exception as error:
            record['status'], record['reason'] = 'fail', f'{type(error).__name__}: {str(error).splitlines()[0][:300]}'
        if self.selections:
            record['selections'] = self.selections
        shot = self.out / f'{index:02d}.png'
        page.screenshot(path=str(shot))
        record['screenshot'] = shot.name
        record['seconds'] = round(time.monotonic() - start, 1)
        return record

    def _say(self, page, host, model, text, interrupts=(), wait_replies=1):
        editor = page.get_by_role('textbox', name=re.compile('描述你想要构建|发消息或创建任务'))
        if text is not None:
            editor.fill(text)
        start_requests = model.requests
        target_replies = model.final_responses + wait_replies
        page.get_by_role('button', name='发送消息', exact=True).click()
        send = page.get_by_role('button', name='发送消息', exact=True)
        deadline = time.monotonic() + TURN_TIMEOUT[self.level]
        pending = [dict(item, _done=False) for item in interrupts]
        while time.monotonic() < deadline:
            for item in pending:
                if item['_done']:
                    continue
                when = item.get('when', {})
                matched = True
                if 'requests' in when:
                    matched = model.requests - start_requests >= int(when['requests'])
                if matched and 'calls' in when:
                    matched = len(model.turn_calls()) >= int(when['calls'])
                if matched:
                    for action in item.get('do', []):
                        self._do(page, host, action)
                    item['_done'] = True
                    model.interrupt_done.set()
            page.wait_for_timeout(100)
            if model.errors:
                raise StepFailed('model server: ' + model.errors[0])
            if FAILED_TURN.search(page.locator('main').inner_text() if page.locator('main').count() else ''):
                raise StepFailed('host reported a failed turn')
            if model.final_responses >= target_replies and send.count() and send.first.is_visible():
                if missed := [item.get('when') for item in pending if not item['_done']]:
                    raise Unverified(f'required interruption did not occur: {missed}')
                page.wait_for_timeout(500)
                return
        raise StepFailed(f'turn did not finish within {TURN_TIMEOUT[self.level]}s')

    def _select_pdf(self, page, spec):
        # Absolute fixture points from the top left, independent of text-layer metrics.
        canvas = page.locator('canvas[aria-label^="PDF 第"]').first
        expect(canvas).to_be_visible()
        page.locator('.rd-text span').first.wait_for(state='attached')
        page.evaluate('() => document.fonts.ready.then(() => true)')
        box = canvas.bounding_box()
        width, height = spec.get('size', [480, 500])

        def point(x, y):
            return box['x'] + x * box['width'] / width, box['y'] + y * box['height'] / height

        evidence = dict(spec, scale=box['width'] / width)
        if spec.get('scale') == '100%' and abs(box['width'] - width) > 1:
            raise StepFailed(f'expected 100% canvas: {box}')
        if spec.get('scale') == 'larger' and box['width'] <= width:
            raise StepFailed(f'expected enlarged canvas: {box}')
        self.selections.append(evidence)
        if spec.get('copy'):
            origin = page.evaluate('location.origin')
            if re.fullmatch(r'http://127\.0\.0\.1(?::[0-9]+)?', origin):
                page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=origin)
            page.evaluate("navigator.clipboard.writeText('TT_EMPTY')")
        start = point(*spec['from'])
        if spec.get('double'):
            page.mouse.dblclick(*start)
        else:
            page.mouse.move(*start)
            page.mouse.down()
            try:
                for target in spec['to']:
                    page.mouse.move(*point(*target), steps=12)
                    page.wait_for_timeout(40)
                if spec.get('toolbar'):
                    expect(page.get_by_role('button', name='引用', exact=True)).to_be_hidden(timeout=500)
            finally:
                page.mouse.up()
        page.wait_for_timeout(120)
        evidence['selected'] = page.evaluate('String(window.getSelection())')
        selected = evidence['selected'].replace('\r\n', '\n')
        # Chromium on Windows includes one trailing space on double-click.
        if selected != spec['text'] and not (spec.get('double') and selected == spec['text'] + ' '):
            raise StepFailed(f'selected mismatch: {evidence!r}')
        if spec.get('copy') == 'button':
            page.locator('.rd-selection').get_by_role('button', name='复制', exact=True).click(timeout=3000)
        elif spec.get('copy') == 'keyboard':
            page.keyboard.press('Control+c')
        if spec.get('copy'):
            for _ in range(20):
                evidence['clipboard_matches'] = page.evaluate(
                    r"""async text => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n') === text""", selected)
                if evidence['clipboard_matches']:
                    break
                page.wait_for_timeout(50)
            else:
                raise StepFailed('clipboard differs from selection')

    def _do(self, page, host, action):
        if 'select_pdf' in action:
            self._select_pdf(page, action['select_pdf'])
        elif 'draft' in action:
            page.get_by_role('textbox', name=re.compile('描述你想要构建|发消息或创建任务')).fill(action['draft'])
        elif 'capture_zoom' in action:
            self.zoom = measured_zoom(page)
        elif 'click' in action:
            role_locator(page, action['click']).first.click()
        elif 'queue_message' in action:
            text = str(action['queue_message'])
            editor = page.get_by_role('textbox', name=re.compile('描述你想要构建|发消息或创建任务'))
            editor.fill(text)
            button = page.get_by_role('button', name=re.compile('发送消息|排队发送|加入队列')).first
            if not button.is_visible() or not button.is_enabled():
                raise StepFailed('message queue action is unavailable')
            button.click()
        elif 'hold_poll' in action:
            spec = action['hold_poll']
            endpoint = str(spec.get('endpoint', '/ka-reading')) if isinstance(spec, dict) else '/ka-reading'
            target = str(spec.get('action', 'navigate')) if isinstance(spec, dict) else 'navigate'
            page.evaluate('''({endpoint, target}) => {
                if (!window.__ttOriginalFetch) {
                    window.__ttOriginalFetch = window.fetch.bind(window);
                    window.__ttHeldPolls = [];
                    window.__ttHoldPoll = null;
                    window.fetch = async (...args) => {
                        const input = args[0];
                        const init = args[1] || {};
                        const url = typeof input === 'string' ? input : input && input.url || '';
                        let action = '';
                        try {
                            const raw = typeof init.body === 'string' ? init.body : input && input.body;
                            action = JSON.parse(raw || '{}').action || '';
                        } catch {}
                        const response = await window.__ttOriginalFetch(...args);
                        const hold = window.__ttHoldPoll;
                        if (url.includes(endpoint) && action === 'poll' && hold && hold.left > 0) {
                            try {
                                const data = await response.clone().json();
                                const name = data.args && data.args.action;
                                if (!hold.action || hold.action === name) {
                                    hold.left -= 1;
                                    await new Promise((resolve) => window.__ttHeldPolls.push(resolve));
                                }
                            } catch {}
                        }
                        return response;
                    };
                }
                const previous = window.__ttHoldPoll;
                window.__ttHoldPoll = {left: (previous ? previous.left : 0) + 1, endpoint, action: target};
            }''', {'endpoint': endpoint, 'target': target})
        elif 'wait_held' in action:
            deadline = time.monotonic() + int(action['wait_held']) / 1000
            while time.monotonic() < deadline:
                if page.evaluate('() => (window.__ttHeldPolls || []).length > 0'):
                    break
                page.wait_for_timeout(50)
            else:
                raise Unverified('required poll window was not observed')
        elif 'wait_page' in action:
            n = int(action['wait_page'])
            expect(page.get_by_role('img', name=f'PDF 第 {n} 页', exact=True)).to_be_visible()
            expect(page.get_by_role('textbox', name='页码', exact=True)).to_have_value(str(n))
        elif 'release_poll' in action:
            if action['release_poll'] is not True:
                raise StepFailed('release_poll must be true')
            if not page.evaluate('''() => {
                const held = window.__ttHeldPolls || [];
                const release = held.shift();
                if (release) release();
                return Boolean(release);
            }'''):
                raise StepFailed('no held reading poll')
        elif 'hover' in action:
            spec = action['hover']
            locator = role_locator(page, spec).first
            locator.hover(position=spec.get('position'))
        elif 'wheel' in action:
            wheel = action['wheel']
            position = wheel.get('position')
            if position:
                page.mouse.move(float(position['x']), float(position['y']))
            if wheel.get('ctrl', False):
                page.keyboard.down('Control')
            try:
                page.mouse.wheel(float(wheel.get('delta_x', wheel.get('deltaX', 0))),
                                 float(wheel.get('delta_y', wheel.get('deltaY', 0))))
            finally:
                if wheel.get('ctrl', False):
                    page.keyboard.up('Control')
        elif 'new_session' in action:
            if action['new_session'] is not True:
                raise StepFailed('new_session action must be true')
            page.get_by_role('button', name=re.compile('新建会话|New Session|New session')).first.click()
            expect(page.get_by_role('textbox', name=re.compile('描述你想要构建'))).to_be_visible()
            self._select_preset(page)
        elif 'fill' in action:
            role_locator(page, action['fill']).first.fill(str(action['fill']['value']))
        elif 'write_file' in action:
            spec = action['write_file']
            if not isinstance(spec, dict) or not isinstance(spec.get('path'), str):
                raise StepFailed('write_file requires a relative path')
            relative = Path(spec['path'])
            if relative.is_absolute() or '..' in relative.parts:
                raise StepFailed('write_file path must stay inside the workspace')
            target = (host.work / relative).resolve()
            if not target.is_relative_to(host.work.resolve()):
                raise StepFailed('write_file path must stay inside the workspace')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(str(spec.get('content', '')), encoding='utf8')
        elif 'press' in action:
            page.keyboard.press(action['press'])
        elif 'wait' in action:
            page.wait_for_timeout(int(action['wait']))
        else:
            raise StepFailed(f'unknown action {action}')
        page.wait_for_timeout(300)

    def _check(self, page, host, model, record, want, before):
        validate_conditions(want)
        calls = record['tool_calls']
        if 'draft' in want or want.get('focused'):
            editor = page.get_by_role('textbox', name=re.compile('描述你想要构建|发消息或创建任务'))
            if want.get('focused'):
                expect(editor).to_be_focused()
            if 'draft' in want:
                value = editor.evaluate("el => el.value ?? el.innerText")
                if want['draft'] not in value:
                    raise StepFailed('draft text was lost')
        if 'user_counts' in want:
            first = next((r for r in record.get('requests', []) if r['tools']), {})
            if first.get('user_counts') != want['user_counts']:
                raise StepFailed(f"sent user message mismatch: {first.get('user_counts')}")
        if want.get('stable_view') and any(
                c['name'] == 'reading_document' and c['args'].get('action') in
                ('open', 'close', 'navigate', 'bookmark_open') for c in calls):
            raise StepFailed('view-changing command during read-only discussion')
        if want.get('hidden_context'):
            requests = [a for a in record.get('requests', []) if a['tools']]
            if not requests or any('reading' in a['views'] for a in requests):
                raise StepFailed('expected an agent request without an injected reading position')
        if 'answer_markers' in want:
            markers = re.findall(r'RD-PAGE-[0-9]+', model.last_reply)
            if markers != want['answer_markers']:
                raise StepFailed(f'unexpected quote and current page markers: {markers}')
            # Accept any tool or sequence, but require evidence for the unquoted fact.
            if not any(markers[-1] in (call['result'] or '') for call in calls):
                raise StepFailed('no source for the current page marker in this turn')
        if 'answer_page' in want:
            target = int(want['answer_page'])
            marker = f'RD-PAGE-{target:02}'
            actual = set(re.findall(r'RD-PAGE-[0-9]+', model.last_reply))
            if actual != {marker} or marker not in page.locator('body').inner_text():
                raise StepFailed(f'expected only {marker} in the final answer, got {sorted(actual)}')
            # A model may have read this page when opening it. Count only
            # results still present in the request, never unrelated sessions.
            sources = calls + getattr(model, 'context_calls', [])
            if not any(c['name'] == 'reading_document' and c['args'].get('action') == 'pages'
                       and marker in (c['result'] or '') and re.search(
                           rf'"page"\s*:\s*{target}\b', c['result']) for c in sources):
                raise StepFailed(f'missing matching source for {marker}')
        if 'system_counts' in want or 'each_offered' in want or 'initial_views' in want:
            requests = [r for r in record.get('requests', []) if r['tools']]
            if not requests:
                raise StepFailed('no agent request with tools')
            if not set(want.get('initial_views', [])).issubset(requests[0]['views']):
                raise StepFailed(f'initial view context mismatch: {requests[0]["views"]}')
            for request in requests:
                if request['system'] != want.get('system_counts', {}):
                    raise StepFailed(f'prompt mismatch: {request["system"]}')
                missing = set(want.get('each_offered', [])) - set(request['tools'])
                if missing:
                    raise StepFailed(f'missing at step {request["step"]}: {sorted(missing)}')
        if want.get('tools'):
            # Live runs check outcomes, not a prescribed sequence. L3 scripts are ordered.
            if self.level == 'L4':
                missing = next((rule for rule in want['tools'] if match_in_order([rule], calls)), None)
            else:
                missing = match_in_order(want['tools'], calls)
            if missing:
                seen = [(c['name'], c['args']) for c in calls]
                raise StepFailed(f'expected tool evidence {missing}; saw {seen}')
        expected = set(want.get('offered', []))
        if self.level == 'L3' and getattr(self, 'cfg', {}).get('preset', 'standard') == 'ptc':
            if expected or calls:
                actual = model.offered.get(model.turn, set())
                if actual != {'run_code'}:
                    raise StepFailed(f'expected only run_code in PTC mode, got {sorted(actual)}')
                expected = {'run_code'}
            if any(c['name'] not in self.scenario['allowed_tools'] for c in calls if 'allowed_tools' in self.scenario):
                raise StepFailed('unexpected inner tool')
        missing = expected - model.offered.get(model.turn, set())
        if missing:
            raise StepFailed(f'tools not offered to the model: {sorted(missing)}')
        if want.get('no_tools') and calls:
            raise StepFailed(f'expected no tool call; saw {[c["name"] for c in calls]}')
        for call in calls:
            raw = call.get('result')
            if not raw or not raw.strip():
                raise StepFailed(f'missing result for {call["name"]}')
            try:
                parsed = json.loads(raw)
            except ValueError:
                parsed = None
            error = (isinstance(parsed, dict) and
                     (parsed.get('error') or parsed.get('success') is False or parsed.get('ok') is False))
            if error or re.match(r'(?i)^\s*(?:error|错误)[:：]', raw):
                expected = any(rule.get('result_contains') and not match_in_order([rule], [call])
                               and any(x in str(rule['result_contains']) for x in
                                       ('error', 'TURN_STOPPED', 'CANVAS_CHANGED'))
                               for rule in want.get('tools', []))
                if not (want.get('allow_tool_errors') and (expected or
                        (self.level == 'L4' and call['args'].get('action') == 'navigate'))):
                    raise StepFailed(f'tool {call["name"]} returned an error: {raw[:300]}')
        if 'zoom' in want:
            # The floating controls auto-hide after 900 ms. A model turn can
            # finish later, so reveal them without changing the zoom or page.
            area = page.get_by_label('阅读页面', exact=True).first
            bounds = area.bounding_box()
            if bounds:
                area.hover(position={'x': 12, 'y': max(1, bounds['height'] - 18)})
            now = measured_zoom(page)
            record['zoom'] = now
            if want['zoom'] == 'fit_page':
                button = page.get_by_role('button', name='整页显示', exact=True)
                expect(button).to_have_attribute('aria-pressed', 'true')
                viewport = page.get_by_label('阅读页面', exact=True).first.bounding_box()
                if not viewport or now[1] > viewport['width'] + 1 or now[2] > viewport['height'] + 1:
                    raise StepFailed('page exceeds viewport')
            else:
                check_zoom(want['zoom'], self.zoom, now)
        for spec in want.get('ui', []):
            locator = role_locator(page, spec).first
            if spec.get('state', 'visible') == 'visible':
                expect(locator).to_be_visible(timeout=15000)
            else:
                expect(locator).to_be_hidden(timeout=15000)
            if 'pressed' in spec:
                expect(locator).to_have_attribute('aria-pressed', str(spec['pressed']).lower())
            if 'contains' in spec:
                expect(locator).to_contain_text(str(spec['contains']), timeout=15000)
            if 'value' in spec:
                expect(locator).to_have_value(str(spec['value']), timeout=15000)
        for name, old in before.items():
            if old is None:
                raise StepFailed(f'{name} did not exist at baseline')
            if digest(host.work / name) != old:
                raise StepFailed(f'{name} changed but should not')
        for name, rule in want.get('files', {}).items():
            problem = file_problem(host.work / name, rule)
            deadline = time.monotonic() + 10
            while problem and time.monotonic() < deadline:
                page.wait_for_timeout(500)
                problem = file_problem(host.work / name, rule)
            if problem:
                raise StepFailed(f'{name}: {problem}')
        body = page.locator('body').inner_text()
        if self.level == 'L4':
            for pattern in want.get('live_reply_patterns', []):
                if not re.search(pattern, model.last_reply) or not re.search(pattern, body):
                    raise StepFailed(f'final answer missing {pattern!r}')
        for piece in want.get('reply_contains', []):
            if piece not in body:
                raise StepFailed(f'page does not show {piece!r}')
