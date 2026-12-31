import unittest
from pathlib import Path


STYLES_PATH = Path(__file__).parents[1] / "website" / "styles.css"


class WebsiteStyleRegressionTests(unittest.TestCase):
    def test_current_navigation_cta_keeps_white_text(self):
        styles = STYLES_PATH.read_text(encoding="utf-8")

        self.assertIn(
            '.primary-nav .nav-cta[aria-current="page"] {\n  color: #fff;',
            styles,
        )

    def test_resource_title_does_not_cover_other_actions(self):
        styles = STYLES_PATH.read_text(encoding="utf-8")
        self.assertNotRegex(styles, r"\.resource-title a::after\s*\{[^}]*position:\s*absolute")


if __name__ == "__main__":
    unittest.main()