"""Edge cases for desk.py: absent inputs, malformed replies and bounded reads.

The happy paths live in test_desk.py, test_desk_security.py and
test_desk_citations.py. This file goes after the branches a reader relies on
when something is *missing*: a key that is not configured, a `.env` that cannot
be read, a provider that answers with a bad status or bad JSON, an artifact too
large to load, an engine state that must not leak broker identifiers.

No network leaves the machine: the HTTP fixtures bind 127.0.0.1 (the only host
`_post` will speak plain HTTP to) and the feed tests mock urllib.
"""

import contextlib
import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

import desk


def _env(**values):
    """Patch the environment, with every key this module reads defaulted empty."""
    base = {"DEEPSEEK_API_KEY": "", "OPENROUTER_API_KEY": "", "ZTT_JEV": ""}
    base.update(values)
    return mock.patch.dict(os.environ, base)


# ------------------------------------------------------------------ the keys

class KeyReaders(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def test_the_environment_wins_over_the_dotenv(self):
        (self.root / ".env").write_text("DEEPSEEK_API_KEY=sk-from-file\n", encoding="utf-8")
        with _env(DEEPSEEK_API_KEY="sk-from-env"):
            self.assertEqual(desk.api_key(self.root), "sk-from-env")

    def test_a_dotenv_value_is_stripped_and_unquoted(self):
        for written, expected in (
                ('DEEPSEEK_API_KEY="sk-double"\n', "sk-double"),
                ("DEEPSEEK_API_KEY='sk-single'\n", "sk-single"),
                ("DEEPSEEK_API_KEY=  sk-plain  \n", "sk-plain")):
            with self.subTest(written=written):
                (self.root / ".env").write_text(written, encoding="utf-8")
                with _env():
                    self.assertEqual(desk.api_key(self.root), expected)

    def test_other_dotenv_lines_are_skipped_and_a_later_match_is_still_found(self):
        (self.root / ".env").write_text(
            "OTHER=1\nDEEPSEEK_API_KEY=sk-after-other\nOPENROUTER_API_KEY=or-after-other\n",
            encoding="utf-8")
        with _env():
            self.assertEqual(desk.api_key(self.root), "sk-after-other")
            self.assertEqual(desk.openrouter_key(self.root), "or-after-other")

    def test_a_dotenv_without_either_key_is_not_configured(self):
        (self.root / ".env").write_text("SOMETHING_ELSE=1\n", encoding="utf-8")
        with _env():
            self.assertIsNone(desk.api_key(self.root))
            self.assertIsNone(desk.openrouter_key(self.root))

    def test_an_empty_or_absent_value_is_not_configured(self):
        with _env():
            self.assertIsNone(desk.api_key(self.root))       # no file at all
            (self.root / ".env").write_text("DEEPSEEK_API_KEY=\n", encoding="utf-8")
            self.assertIsNone(desk.api_key(self.root))       # present, empty
            (self.root / ".env").write_text('DEEPSEEK_API_KEY=""\n', encoding="utf-8")
            self.assertIsNone(desk.api_key(self.root))       # present, empty quotes

    def test_an_unreadable_dotenv_reads_as_absent_not_as_a_crash(self):
        (self.root / ".env").mkdir()
        with _env():
            self.assertIsNone(desk.api_key(self.root))
            self.assertIsNone(desk.openrouter_key(self.root))

    def test_the_openrouter_key_has_the_same_contract(self):
        (self.root / ".env").write_text('OPENROUTER_API_KEY="or-file"\n', encoding="utf-8")
        with _env(OPENROUTER_API_KEY="or-env"):
            self.assertEqual(desk.openrouter_key(self.root), "or-env")
        with _env():
            self.assertEqual(desk.openrouter_key(self.root), "or-file")


class JevSwitchEdges(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def _toml(self, text):
        (self.root / "desk.toml").write_text(text, encoding="utf-8")

    def test_a_dotenv_value_is_read_when_the_environment_is_silent(self):
        (self.root / ".env").write_text("ZTT_JEV='1'\n", encoding="utf-8")
        with _env():
            self.assertTrue(desk.jev_enabled(self.root))

    def test_a_broken_dotenv_off_does_not_fall_through_to_an_on_file(self):
        self._toml("[decisions]\njev_enabled = true\n")
        (self.root / ".env").write_text("ZTT_JEV=maybe\n", encoding="utf-8")
        with _env():
            self.assertFalse(desk.jev_enabled(self.root))

    def test_a_dotenv_without_the_key_falls_back_to_the_file(self):
        self._toml("[decisions]\njev_enabled = true\n")
        (self.root / ".env").write_text("SOMETHING_ELSE=1\n", encoding="utf-8")
        with _env():
            self.assertTrue(desk.jev_enabled(self.root))

    def test_a_section_that_is_not_a_table_or_a_flag_that_is_not_a_bool_is_off(self):
        for text in ("decisions = 1\n", "[decisions]\njev_enabled = 'yes'\n"):
            with self.subTest(text=text):
                self._toml(text)
                with _env():
                    self.assertFalse(desk.jev_enabled(self.root))


# ------------------------------------------------------------- the endpoint

class _Endpoint:
    """A loopback HTTP fixture: the only host _post speaks plain HTTP to."""

    def __init__(self):
        self.status = 200
        self.body = b"{}"
        self.location = None
        self.hits = 0
        outer = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self):  # noqa: N802 - the base class names it
                outer.hits += 1
                length = int(self.headers.get("Content-Length", 0))
                self.rfile.read(length)
                if outer.location:
                    self.send_response(302)
                    self.send_header("Location", outer.location)
                    self.end_headers()
                    return
                self.send_response(outer.status)
                self.send_header("Content-Length", str(len(outer.body)))
                self.end_headers()
                self.wfile.write(outer.body)

            def log_message(self, *a):
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}/chat/completions"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *a):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)


class EndpointFailures(unittest.TestCase):
    def test_an_http_status_is_named_with_its_code(self):
        with _Endpoint() as e:
            e.status = 503
            with self.assertRaises(desk.DeskError) as ctx:
                desk._post({"a": 1}, "k", url=e.url)
        self.assertIn("HTTP 503", str(ctx.exception))

    def test_a_body_that_is_not_json_is_named_as_invalid_json(self):
        for body in (b"<html>oops</html>", b"\xff\xfe{}"):
            with self.subTest(body=body), _Endpoint() as e:
                e.body = body
                with self.assertRaises(desk.DeskError) as ctx:
                    desk._post({}, "k", url=e.url)
                self.assertIn("invalid JSON", str(ctx.exception))

    def test_an_oversized_response_is_refused(self):
        with _Endpoint() as e, mock.patch.object(desk, "MAX_RESPONSE", 8):
            e.body = b'{"padding": "way past eight bytes"}'
            with self.assertRaises(desk.DeskError) as ctx:
                desk._post({}, "k", url=e.url)
        self.assertIn("size limit", str(ctx.exception))

    def test_a_redirect_is_refused_instead_of_followed(self):
        with _Endpoint() as e:
            e.location = "https://api.deepseek.com/chat/completions"
            with self.assertRaises(desk.DeskError) as ctx:
                desk._post({}, "k", url=e.url)
        self.assertIn("redirect refused", str(ctx.exception))
        self.assertEqual(e.hits, 1)


# --------------------------------------------------------- the model reply

class ChatEnvelopeEdges(unittest.TestCase):
    TEXT = '{"agent":"chief","summary":"x"}'

    def _reply(self, **kw):
        base = {"model": "served-model",
                "usage": {"prompt_tokens": 3, "completion_tokens": 4},
                "choices": [{"finish_reason": "stop",
                             "message": {"content": self.TEXT}}]}
        base.update(kw)
        return base

    def test_metadata_records_the_served_model_and_usage(self):
        meta = {}
        with mock.patch.object(desk, "_post", return_value=self._reply()):
            desk.chat([], "k", meta=meta)
        self.assertEqual(meta["model"], "served-model")
        self.assertEqual(meta["usage"], {"prompt_tokens": 3, "completion_tokens": 4})

    def test_usage_absent_is_recorded_as_absent_not_zero(self):
        meta = {}
        with mock.patch.object(desk, "_post", return_value=self._reply(usage=None)):
            desk.chat([], "k", meta=meta)
        self.assertIsNone(meta["usage"])

    def test_a_reply_that_will_not_name_its_model_is_refused(self):
        for bad in (None, "", "   ", 7):
            with self.subTest(model=bad):
                meta = {}
                with mock.patch.object(desk, "_post", return_value=self._reply(model=bad)):
                    with self.assertRaises(desk.DeskError):
                        desk.chat([], "k", meta=meta)
                self.assertEqual(meta, {}, "meta must not be half-filled on failure")


class ObjectEdges(unittest.TestCase):
    def test_a_plain_text_answer_is_named_as_non_json(self):
        with self.assertRaises(desk.DeskError) as ctx:
            desk._object("I could not decide")
        self.assertIn("did not return JSON", str(ctx.exception))

    def test_json_that_is_not_an_object_is_refused(self):
        for text in ("[1, 2]", '"stand_down"', "3"):
            with self.subTest(text=text):
                with self.assertRaises(desk.DeskError) as ctx:
                    desk._object(text)
                self.assertIn("not an object", str(ctx.exception))

    def test_a_language_tagged_fence_is_unwrapped(self):
        self.assertEqual(desk._object('```json\n{"agent": "chief"}\n```'),
                         {"agent": "chief"})


# ------------------------------------------------------------ note schemas

class NoteValidationEdges(unittest.TestCase):
    def test_an_oversized_note_is_refused_before_its_fields_are_judged(self):
        note = {"agent": "chief", "summary": "a" * 4000,
                "contradictions": ["b" * 4000] * 3, "watch": "c" * 4000}
        self.assertEqual(desk._validate_note(note, "", "chief"),
                         "advisory exceeds the size limit")

    def test_a_bad_contradiction_list_is_named(self):
        for value in ("none", ["a", "b", "c", "d"], [""], [1]):
            with self.subTest(value=value):
                note = {"agent": "chief", "summary": "ok", "contradictions": value}
                self.assertEqual(desk._validate_note(note, "", "chief"),
                                 "invalid contradictions")

    def test_a_chief_summary_over_120_words_is_refused(self):
        note = {"agent": "chief", "summary": " ".join(["word"] * 121)}
        self.assertEqual(desk._validate_note(note, "", "chief"),
                         "chief summary exceeds the word limit")

    def test_a_skeptic_needs_a_known_verdict_and_a_reason(self):
        for note in ({"agent": "skeptic", "symbol": "X", "verdict": "buy", "reasons": ["r"]},
                     {"agent": "skeptic", "symbol": "X", "verdict": "noise", "reasons": []}):
            with self.subTest(note=note):
                self.assertEqual(desk._validate_note(note, "", "skeptic"),
                                 "invalid skeptic verdict or reasons")


class ScoutValidation(unittest.TestCase):
    SRC = 'snapshot {"symbol": "AAAUSD"}'

    def _note(self, **kw):
        item = {"headline": "Oil", "source": "feed", "symbols": ["AAAUSD"],
                "stance": "neutral", "why": "supply"}
        base = {"agent": "scout", "items": [item], "caveat": "none"}
        base.update(kw)
        return base

    def test_a_well_formed_note_passes(self):
        self.assertIsNone(desk._validate_note(self._note(), self.SRC, "scout"))

    def test_items_must_be_a_list_of_at_most_twenty(self):
        for value in ("none", [self._note()["items"][0]] * 21):
            with self.subTest(value=str(value)[:30]):
                self.assertEqual(
                    desk._validate_note(self._note(items=value), self.SRC, "scout"),
                    "invalid scout items")

    def test_each_item_has_exactly_the_five_fields(self):
        item = self._note()["items"][0]
        for bad in ({**item, "extra": "x"},
                    {k: v for k, v in item.items() if k != "why"}):
            with self.subTest(item=bad):
                self.assertEqual(
                    desk._validate_note(self._note(items=[bad]), self.SRC, "scout"),
                    "invalid scout item fields")

    def test_empty_item_text_is_refused(self):
        item = {**self._note()["items"][0], "headline": "   "}
        self.assertEqual(desk._validate_note(self._note(items=[item]), self.SRC, "scout"),
                         "invalid scout item text")

    def test_an_unknown_stance_is_refused(self):
        item = {**self._note()["items"][0], "stance": "bullish"}
        self.assertEqual(desk._validate_note(self._note(items=[item]), self.SRC, "scout"),
                         "invalid scout stance")

    def test_a_symbol_the_snapshot_does_not_list_is_refused(self):
        item = {**self._note()["items"][0], "symbols": ["NOPE"]}
        self.assertEqual(desk._validate_note(self._note(items=[item]), self.SRC, "scout"),
                         "scout named an unknown symbol")

    def test_an_empty_symbol_list_is_allowed(self):
        item = {**self._note()["items"][0], "symbols": []}
        self.assertIsNone(desk._validate_note(self._note(items=[item]), self.SRC, "scout"))


# ----------------------------------------------------------- the citations

class CitationEdges(unittest.TestCase):
    def test_a_non_finite_source_figure_is_not_citable(self):
        note = {"agent": "chief", "summary": "value 1e999"}
        self.assertEqual(desk.uncited(note, "value 1e999"), ["1e999"])

    def test_zero_is_citable_only_when_the_source_has_a_zero(self):
        note = {"agent": "chief", "summary": "value 0.0"}
        self.assertEqual(desk.uncited(note, "value 0.04"), ["0.0"])
        self.assertEqual(desk.uncited(note, "value 0"), [])

    def test_scientific_notation_cites_by_value(self):
        note = {"agent": "chief", "summary": "value 1e3"}
        self.assertEqual(desk.uncited(note, "value 1000"), [])

    def test_non_ascii_digits_are_compared_by_value_not_skipped(self):
        # _NUM's \d also matches Unicode decimal digits, and float()/Decimal()
        # parse them - so "٩٩" is 99, rejected when unmeasured and accepted
        # when the source really says 99. A non-ASCII rendering is not a way
        # around the fabrication check.
        note = {"agent": "chief", "summary": "win rate ٩٩%"}
        self.assertEqual(desk._guard(note, "no figures here")["status"], "rejected")
        self.assertEqual(desk._guard(note, "win rate 99%")["status"], "ok")


# ------------------------------------------------------------- the digest

class DigestEdges(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def test_a_large_ledger_is_read_from_the_tail_only(self):
        rows = [f"row-{i:05d} | universe=1 | STAND_DOWN" for i in range(1000)]
        (self.root / "funnel_history.log").write_text("\n".join(rows) + "\n",
                                                      encoding="utf-8")
        text = desk.digest(self.root)
        self.assertIn("row-00999", text)
        self.assertNotIn("row-00000", text)

    def test_an_unreadable_ledger_is_reported_not_omitted(self):
        (self.root / "funnel_history.log").mkdir()
        self.assertIn("LEDGER: present but unreadable", desk.digest(self.root))

    def test_an_oversized_artifact_is_refused_rather_than_loaded(self):
        (self.root / "tier3_results.json").write_text('{"results": []}', encoding="utf-8")
        with mock.patch.object(desk, "MAX_ARTIFACT", 4):
            self.assertIn("tier3_results.json: present but unreadable",
                          desk.digest(self.root))

    def test_an_unreadable_artifact_is_named(self):
        (self.root / "tier2_candidates.json").mkdir()
        self.assertIn("tier2_candidates.json: present but unreadable", desk.digest(self.root))

    def test_broken_json_in_an_artifact_is_named(self):
        (self.root / "tier3_results.json").write_text("not json", encoding="utf-8")
        self.assertIn("tier3_results.json: present but unreadable", desk.digest(self.root))

    def test_engine_state_is_summarised_without_broker_identifiers(self):
        state = {"ok": True, "applied": 2, "generated_utc": "2026-12-07T10:00:00Z",
                 "positions": [{"ticket": 987654321, "symbol": "EURUSD", "volume": 0.01}]}
        (self.root / "engine_state.json").write_text(json.dumps(state), encoding="utf-8")
        text = desk.digest(self.root)
        self.assertIn('"positions_count": 1', text)
        self.assertIn("2026-12-07T10:00:00Z", text)
        self.assertNotIn("987654321", text)
        self.assertNotIn("EURUSD", text)

    def test_the_newest_generation_is_the_one_read(self):
        (self.root / "engine_state.1.json").write_text(json.dumps({"ok": True}),
                                                      encoding="utf-8")
        (self.root / "engine_state.2.json").write_text(json.dumps({"ok": False}),
                                                      encoding="utf-8")
        text = desk.digest(self.root)
        self.assertIn('"ok": false', text)
        self.assertNotIn('"ok": true', text)

    def test_positions_that_are_not_a_list_are_reported_as_unknown(self):
        (self.root / "engine_state.json").write_text(
            json.dumps({"ok": True, "positions": "flat"}), encoding="utf-8")
        self.assertIn('"positions_count": null', desk.digest(self.root))

    def test_a_broken_engine_state_is_named(self):
        for body in ("not json", json.dumps([1, 2])):
            with self.subTest(body=body):
                (self.root / "engine_state.json").write_text(body, encoding="utf-8")
                self.assertIn("ENGINE: present but unreadable", desk.digest(self.root))
        with mock.patch.object(desk, "MAX_ARTIFACT", 4):
            self.assertIn("ENGINE: present but unreadable", desk.digest(self.root))


# -------------------------------------------------------------- the feeds

class _FakeResponse:
    def __init__(self, body):
        self.body = body

    def read(self, n=-1):
        return self.body if n is None or n < 0 else self.body[:n]

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _FakeOpener:
    def __init__(self, replies):
        self.replies = list(replies)
        self.urls = []

    def open(self, request, timeout=None):
        self.urls.append(request.full_url)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return _FakeResponse(reply)


RSS = ("<rss><channel><item><title>One</title></item>"
       "<item><title>Two</title></item></channel></rss>")

FEEDS = ["https://one.example/rss", "https://two.example/rss"]


class HeadlineEdges(unittest.TestCase):
    def test_items_are_capped_across_feeds(self):
        opener = _FakeOpener([RSS.encode(), RSS.encode()])
        with mock.patch.object(desk.urllib.request, "build_opener", return_value=opener):
            items = desk.headlines(FEEDS, limit=3)
        self.assertEqual([i["headline"] for i in items], ["One", "Two", "One"])
        self.assertEqual(opener.urls, FEEDS)

    def test_a_full_limit_stops_fetching_further_feeds(self):
        opener = _FakeOpener([RSS.encode()])
        with mock.patch.object(desk.urllib.request, "build_opener", return_value=opener):
            items = desk.headlines(FEEDS, limit=2)
        self.assertEqual([i["headline"] for i in items], ["One", "Two"])
        self.assertEqual(opener.urls, FEEDS[:1])

    def test_a_dead_feed_is_reported_and_the_next_one_still_parses(self):
        opener = _FakeOpener([OSError("connection reset"), RSS.encode()])
        with mock.patch.object(desk.urllib.request, "build_opener", return_value=opener):
            items = desk.headlines(FEEDS, limit=3)
        self.assertEqual(items[0]["headline"], "One")
        self.assertEqual(items[-1]["source"], "desk")
        self.assertIn("FEED ERROR", items[-1]["headline"])
        self.assertIn(FEEDS[0], items[-1]["headline"])

    def test_an_oversized_feed_is_refused(self):
        with mock.patch.object(desk, "MAX_FEED", 16), \
             mock.patch.object(desk.urllib.request, "build_opener",
                               return_value=_FakeOpener([RSS.encode()])):
            items = desk.headlines(FEEDS[:1])
        self.assertIn("feed exceeds size limit", items[0]["headline"])

    def test_a_utf8_bom_is_not_part_of_the_first_tag(self):
        opener = _FakeOpener([b"\xef\xbb\xbf" + RSS.encode()])
        with mock.patch.object(desk.urllib.request, "build_opener", return_value=opener):
            items = desk.headlines(FEEDS[:1])
        self.assertEqual(items[0]["headline"], "One")

    def test_atom_entries_and_namespaced_titles_are_parsed(self):
        atom = ('<feed xmlns="http://www.w3.org/2005/Atom">'
                '<entry><title>Atom headline</title></entry>'
                '<entry><summary>no title here</summary></entry></feed>')
        items = desk._parse_feed(atom, "https://feeds.example/atom")
        self.assertEqual([i["headline"] for i in items], ["Atom headline"])


class FeedRefusalEdges(unittest.TestCase):
    def test_a_hostless_url_is_named(self):
        self.assertEqual(desk._feed_refusal("https:///feed"), "feed URL has no host")

    def test_a_public_ip_is_not_a_local_address(self):
        self.assertIsNone(desk._feed_refusal("https://93.184.216.34/feed"))


# -------------------------------------------------------------- the roles

class ScoutRole(unittest.TestCase):
    def test_the_payload_is_the_snapshot_plus_at_most_40_headlines(self):
        seen = {}

        def fake_chat(messages, key, **kw):
            seen["user"] = messages[-1]["content"]
            return {"agent": "scout", "items": [], "caveat": "none"}

        heads = [{"headline": f"h{i}"} for i in range(50)]
        with mock.patch.object(desk, "chat", side_effect=fake_chat):
            out = desk.scout(heads, '{"symbol": "AAAUSD"}', "k")
        self.assertEqual(out["status"], "ok")
        self.assertIn("SNAPSHOT:", seen["user"])
        self.assertIn("h39", seen["user"])
        self.assertNotIn("h40", seen["user"])


class SkepticRole(unittest.TestCase):
    RESULTS = [{"symbol": "AAAUSD", "significance": {"t_stat_R": -19.78}},
               {"symbol": "BBBUSD", "significance": {"t_stat_R": -2.11}}]

    def _guard_note(self, note):
        with mock.patch.object(desk, "chat", return_value=note):
            return desk.skeptic(self.RESULTS, "facts", "k")

    def test_a_note_about_a_known_candidate_is_scoped_to_that_candidate(self):
        out = self._guard_note({"agent": "skeptic", "symbol": "BBBUSD",
                                "verdict": "noise", "reasons": ["t -2.11 is noise"]})
        self.assertEqual(out["status"], "ok")
        self.assertNotIn("citation_warning", out)

    def test_a_candidate_cannot_quote_another_candidates_figure(self):
        out = self._guard_note({"agent": "skeptic", "symbol": "BBBUSD",
                                "verdict": "noise", "reasons": ["t -19.78 is decisive"]})
        self.assertEqual(out["status"], "rejected")

    def test_a_note_about_an_unknown_candidate_warns_and_checks_the_whole_source(self):
        out = self._guard_note({"agent": "skeptic", "symbol": "ZZZUSD",
                                "verdict": "noise", "reasons": ["t -2.11 is noise"]})
        self.assertEqual(out["status"], "ok")
        self.assertIn("ZZZUSD", out["citation_warning"])


class RunAggregation(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    @staticmethod
    def _note_for(role):
        return {
            "scout": {"agent": "scout", "items": [], "caveat": "none"},
            "skeptic": {"agent": "skeptic", "symbol": "NERUSD", "verdict": "noise",
                        "reasons": ["sample too small"]},
            "chief": {"agent": "chief", "summary": "nothing to report",
                      "contradictions": [], "watch": "none"},
            "jury": {"agent": "jury", "verdict": "stand_down", "size_lots": 0.01,
                     "why": "nothing cleared the bar", "conditions": []},
        }[role]

    def _chat(self, fail=(), models=None, usage=None):
        models = models or {}

        def fake(messages, key, **kw):
            system = messages[0]["content"]
            role = next(name for name, marker in (
                ("scout", "You are the scout"),
                ("skeptic", "You are the risk officer"),
                ("chief", "You are the chief of staff"),
                ("jury", "You are the final judge")) if marker in system)
            if role in fail:
                raise desk.DeskError(f"{role} exploded")
            meta = kw.get("meta")
            if meta is not None:
                meta["model"] = models.get(role, desk.DEFAULT_MODEL)
                meta["usage"] = usage
            return self._note_for(role)
        return fake

    def _run(self, feeds=None, **patches):
        defaults = {"api_key": mock.patch.object(desk, "api_key", return_value="k"),
                    "chat": mock.patch.object(desk, "chat", side_effect=self._chat())}
        defaults.update(patches)
        with contextlib.ExitStack() as stack:
            for patch in defaults.values():
                stack.enter_context(patch)
            return desk.run(self.root, feeds=feeds, model=desk.DEFAULT_MODEL)

    def test_a_clean_run_is_ok(self):
        notes = self._run()
        self.assertEqual(notes["status"], "ok")
        self.assertEqual(notes["model_returned"], desk.DEFAULT_MODEL)
        self.assertEqual(notes["model_drift_roles"], {})
        self.assertNotIn("model_drift", notes)

    def test_one_failed_role_is_partial(self):
        notes = self._run(chat=mock.patch.object(desk, "chat",
                                                side_effect=self._chat(fail={"chief"})))
        self.assertEqual(notes["roles"]["chief"]["status"], "error")
        self.assertEqual(notes["status"], "partial")

    def test_a_failed_judge_is_partial_too(self):
        notes = self._run(chat=mock.patch.object(desk, "chat",
                                                side_effect=self._chat(fail={"jury"})))
        self.assertEqual(notes["roles"]["jury"]["status"], "error")
        self.assertEqual(notes["status"], "partial")

    def test_every_model_role_failing_is_an_error_not_ok(self):
        notes = self._run(chat=mock.patch.object(
            desk, "chat", side_effect=self._chat(fail={"skeptic", "chief", "jury"})))
        self.assertEqual(notes["status"], "error")

    def test_a_mixed_model_fleet_claims_no_single_served_model(self):
        (self.root / "tier3_results.json").write_text(json.dumps(
            {"results": [{"symbol": "NERUSD", "significance": {"t_stat_R": -19.78}}]}),
            encoding="utf-8")
        usage = {"prompt_tokens": 5, "completion_tokens": 2}
        notes = self._run(chat=mock.patch.object(
            desk, "chat",
            side_effect=self._chat(models={"skeptic": "model-b", "chief": "model-a",
                                           "jury": "model-a"}, usage=usage)))
        self.assertIsNone(notes["model_returned"])
        self.assertEqual(notes["model_drift_roles"],
                         {"skeptic": "model-b", "chief": "model-a", "jury": "model-a"})
        self.assertEqual(notes["usage"], usage)
        self.assertEqual(notes["usage_total"],
                         {"prompt_tokens": 15, "completion_tokens": 6})

    def test_a_role_that_reports_no_usage_leaves_the_run_usage_null(self):
        notes = self._run(chat=mock.patch.object(
            desk, "chat", side_effect=self._chat(usage=None)))
        self.assertIsNone(notes["usage"])
        self.assertEqual(notes["usage_total"],
                         {"prompt_tokens": 0, "completion_tokens": 0})

    def test_a_failing_decision_layer_is_recorded_and_does_not_take_the_run(self):
        notes = self._run(jev=mock.patch.object(desk, "jev",
                                               side_effect=RuntimeError("boom")))
        self.assertEqual(notes["jev"]["status"], "error")
        self.assertIn("boom", notes["jev"]["reason"])
        self.assertEqual(notes["status"], "ok")

    def test_a_tier3_file_that_is_not_an_object_is_ignored(self):
        (self.root / "tier3_results.json").write_text("[1, 2]", encoding="utf-8")
        notes = self._run()
        self.assertEqual(notes["roles"]["skeptic"]["status"], "no candidate")

    def test_the_scout_is_asked_again_only_when_its_note_was_rejected(self):
        scout_call = mock.Mock(side_effect=[{"status": "rejected", "agent": "scout"},
                                            {"status": "ok", "agent": "scout"}])
        notes = self._run(
            feeds=["https://feeds.example/rss"],
            headlines=mock.patch.object(desk, "headlines", return_value=[]),
            scout=mock.patch.object(desk, "scout", scout_call))
        self.assertEqual(scout_call.call_count, 2)
        self.assertEqual(notes["roles"]["scout"]["status"], "ok")

    def test_a_second_rejection_is_kept_not_retried_forever(self):
        scout_call = mock.Mock(side_effect=[{"status": "rejected", "agent": "scout"}] * 2)
        notes = self._run(
            feeds=["https://feeds.example/rss"],
            headlines=mock.patch.object(desk, "headlines", return_value=[]),
            scout=mock.patch.object(desk, "scout", scout_call))
        self.assertEqual(scout_call.call_count, 2)
        self.assertEqual(notes["roles"]["scout"]["status"], "rejected")
        self.assertEqual(notes["status"], "rejected")

    def test_a_scout_that_raises_is_recorded_as_an_error(self):
        notes = self._run(
            feeds=["https://feeds.example/rss"],
            headlines=mock.patch.object(desk, "headlines", return_value=[]),
            scout=mock.patch.object(desk, "scout", side_effect=desk.DeskError("bad note")))
        self.assertEqual(notes["roles"]["scout"]["status"], "error")
        self.assertEqual(notes["status"], "partial")

    def test_the_scout_is_called_when_a_feed_is_configured(self):
        with mock.patch.object(desk, "api_key", return_value="k"), \
             mock.patch.object(desk, "headlines", return_value=[]), \
             mock.patch.object(desk, "chat", side_effect=self._chat()):
            notes = desk.run(self.root, feeds=["https://feeds.example/rss"],
                             model=desk.DEFAULT_MODEL)
        self.assertEqual(notes["roles"]["scout"]["status"], "ok")
        self.assertEqual(notes["role_metadata"]["scout"]["model"], desk.DEFAULT_MODEL)


# --------------------------------------------------- the decision answers

class DecisionAnswerEdges(unittest.TestCase):
    def test_an_answer_the_provider_omitted_is_recorded_as_missing(self):
        reply = {"model": "m",
                 "answers": {"attention": {"type": "choice", "choice": "show"}},
                 "usage": {}}
        with mock.patch.object(desk, "_post", return_value=reply):
            out = desk.jev("facts", {}, "k")
        self.assertEqual(out["answers"]["attention"],
                         {"type": "choice", "choice": "show"})
        self.assertEqual(out["answers"]["grounded"], {"missing": True})

    def test_a_reply_without_a_model_or_usage_still_has_honest_defaults(self):
        with mock.patch.object(desk, "_post", return_value={}):
            out = desk.jev("facts", {}, "k")
        self.assertEqual(out["status"], "ok")
        self.assertEqual(out["model"], desk.JEV_MODEL)
        self.assertEqual(out["usage"], {})
        self.assertEqual(out["answers"]["attention"], {"missing": True})


if __name__ == "__main__":
    unittest.main()
