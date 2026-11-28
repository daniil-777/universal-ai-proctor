"""Regression tests for the on-device reader's versioned static release."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("web_release", Path(__file__).with_name("document-browser.py"))
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)


class BrowserReleaseTests(unittest.TestCase):
    def test_legacy_proxy_survives_install_and_rollback(self):
        original = Path(__file__).with_name("Caddyfile").read_text()
        routed = web.switch_config(original, True)
        self.assertEqual(routed.count(web.IMPORT), 1)
        self.assertEqual(web.switch_config(routed, True), routed)
        self.assertEqual(web.switch_config(routed, False), original)
        with self.assertRaises(ValueError):
            web.switch_config(original.replace("app:8101", "unknown:8101"), True)

    def test_published_tree_excludes_private_and_ambiguous_paths(self):
        for good in ["public/index.html", "public/assets/_commonjs-a12.js", "public/document-readers/pdf/cmaps/A.bcmap"]:
            self.assertTrue(web.allowed(good), good)
        for bad in ["../public/index.html", "public/assets/../secret", "public/.env", "/public/assets/a",
                    "public/assets//a", "public/document-readers/.hidden/x", "public/assets/../../config"]:
            self.assertFalse(web.allowed(bad), bad)

    def test_current_pointer_and_rollback_select_exact_revisions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            revisions = ["a" * 40, "b" * 40]
            for rev in revisions:
                build = root / "releases" / rev / "public"
                build.mkdir(parents=True)
                (build / "index.html").write_text(rev)
            self.assertEqual(web.selected(root), "legacy")
            for rev in [*revisions, revisions[0], "legacy"]:
                web.point(root, rev)
                self.assertEqual(web.selected(root), rev)
            with self.assertRaises(ValueError):
                web.point(root, "c" * 40)


if __name__ == "__main__":
    unittest.main()
