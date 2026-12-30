"""Negative controls for the real host scenario runner. No network or DSH needed."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch, MagicMock
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'testkit'))
import scenario

CASES = ROOT / 'tests' / 'scenarios'


class ScenarioTests(unittest.TestCase):
    def test_ptc_result_requires_the_nested_value(self):
        from model import program_result
        for raw in ['done', '{}', '{"ok":false}', '{"ok":true,"value":null}']:
            self.assertTrue(program_result(raw).startswith('Error:'), raw)
        self.assertEqual(program_result('{"ok":true,"value":{"success":false}}\nHost notice'), '{"success":false}')
        self.assertEqual(program_result('{"ok":true,"value":"page two"}'), 'page two')

    def test_previous_page_evidence_only_counts_while_in_context(self):
        call = dict(id='previous', name='reading_document', args={'action': 'pages'})
        server = SimpleNamespace(calls=[call])
        scenario.ModelServer._attach_results(server, [
            dict(role='tool', tool_call_id='previous', content='{"page":10,"text":"RD-PAGE-10"}')])
        self.assertEqual(server.context_calls, [call])
        scenario.ModelServer._attach_results(server, [dict(role='user', content='RD-PAGE-10')])
        self.assertEqual(server.context_calls, [])

    def test_incomplete_model_output(self):
        for reason in ('length', 'content_filter'):
            server = SimpleNamespace(errors=[])
            self.assertTrue(scenario.ModelServer._gateway_error(server, {'choices':[{'finish_reason':reason}]}))
            self.assertTrue(server.errors)


    def test_zoom_requires_label_and_geometry(self):
        base = (80, 480, 640)
        scenario.check_zoom('larger', base, (100, 600, 800))
        for wrong in ((80, 480, 640), (100, 480, 640), (80, 600, 800)):
            with self.assertRaises(scenario.StepFailed):
                scenario.check_zoom('larger', base, wrong)
        with self.assertRaises(scenario.StepFailed):
            scenario.check_zoom('same', base, (80, 481, 640))


    def test_missing_result_or_error_is_not_success(self):
        for result in (None, '', '{"success":false}', '{"error":"bad"}'):
            with self.subTest(result=result), self.assertRaises(scenario.StepFailed):
                self.check({'tools': [{'name': 'test'}]},
                           calls=[dict(name='test', args={}, result=result)])

    def test_missing_scenario_fails(self):
        with self.assertRaisesRegex(scenario.StepFailed, 'missing'):
            scenario.load(ROOT / 'tests' / 'missing', level='L4')

    def test_live_selection(self):
        live = scenario.load(CASES, level='L4')
        scripted = scenario.load(CASES, level='L3')
        self.assertTrue(live and scripted)
        self.assertFalse({s['id'] for s in live} & {s['id'] for s in scripted})
        for case in live:
            self.assertEqual(case['level'], 'L4')
            self.assertNotIn('allowed_tools', case)
            self.assertFalse(any('script' in step for step in case['steps']))

    def test_misspelled_condition_fails(self):
        with self.assertRaisesRegex(scenario.StepFailed, 'min_objets'):
            self.check({'min_objets': 10})

    def test_missing_interrupt_is_unverified(self):
        page = MagicMock()
        page.locator.return_value.count.return_value = 0
        model = MagicMock(turn=1, finished={1}, requests=0, errors=[], offered={})
        model.turn_calls.return_value = []
        type(model).final_responses = unittest.mock.PropertyMock(side_effect=[0, 1])
        s = scenario.Session({}, 'L3', {}, ROOT)
        record = s._step(page, MagicMock(), model, 1, {
            'say': 'test', 'interrupts': [{'when': {'calls': 3}, 'do': []}]})
        self.assertEqual(record['status'], 'unverified', record)

    def check(self, want, answer='', objects=(), calls=None, captures=None):
        page = MagicMock()
        page.locator.return_value.inner_text.return_value = answer
        model = SimpleNamespace(turn=1, offered={}, last_reply=answer)
        s = scenario.Session({}, 'L4', {}, ROOT)
        s.captures = captures or {}
        s._canvas_objects = lambda _: list(objects)
        with patch.object(scenario, 'expect'):
            s._check(page, None, model, {'tool_calls': calls or []}, want, {})

    def test_correct_tool_wrong_or_mixed_reply(self):
        case = yaml.safe_load((CASES / 'reading-RD-02.yaml').read_text(encoding='utf8'))
        for step, number in zip(case['steps'][1:], [10, 9, 30], strict=True):
            marker = f'RD-PAGE-{number:02}'
            calls = [dict(name='reading_document', args={'action': 'pages', 'page': number},
                          result='{"page":%d,"text":"%s"}' % (number, marker))]
            self.check(step['expect'], marker, calls=calls)
            for bad in ('第 99 页的标记是 RD-PAGE-99', marker + ' RD-PAGE-99', ''):
                with self.subTest(number=number, bad=bad), self.assertRaises(scenario.StepFailed):
                    self.check(step['expect'], bad, calls=calls)
            with self.assertRaises(scenario.StepFailed):
                self.check(step['expect'], marker, calls=[dict(calls[0], result='{"page":99}')])

    def test_read_does_not_move_temporarily(self):
        case = yaml.safe_load((CASES / 'reading-RD-02.yaml').read_text(encoding='utf8'))
        calls = [dict(name='reading_document', args={'action': a}, result=r)
                 for a, r in [('navigate', '{"page":9}'), ('navigate', '{"page":10}'),
                              ('pages', '{"page":10,"text":"RD-PAGE-10"}')]]
        with self.assertRaises(scenario.StepFailed):
            self.check(case['steps'][1]['expect'], 'RD-PAGE-10', calls=calls)


if __name__ == '__main__':
    unittest.main()
