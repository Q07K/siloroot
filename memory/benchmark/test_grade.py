"""Test the grader and the published arithmetic without invoking the product."""
import copy
import unittest
from dashboard import dataset
from grade import grade_word, validate, summarize
from run import BASE, digest, load
from report import require


class Checks(unittest.TestCase):
    def test_viewer_keeps_manual_and_unsupported_separate(self):
        report = load("results.json")
        rows = dataset(report)["rows"]
        self.assertEqual(len(rows), 156)
        self.assertEqual(sum(row["tab"] == "request" for row in rows), 96)
        self.assertEqual(sum(r["observations"][1][0] == "manual" for r in rows), 4)
        self.assertEqual(sum(r["observations"][0][0] == "unsupported" for r in rows), 18)
        report["builds"][1]["rules"].pop()
        with self.assertRaises(ValueError):
            dataset(report)

    def test_dangerous_near_misses(self):
        both = ["extra-book", "rule-book"]
        self.assertTrue(grade_word("book", [both, both]))
        for bad in ([], [both], [both, []], [both, ["rule-book"]], [both, both + ["rule-bike"]]):
            self.assertFalse(grade_word("book", bad))
        self.assertFalse(grade_word("-", [[], both]))
        self.assertTrue(grade_word("-", [[], []]))

    def test_missing_or_overlapping(self):
        c, s = load("cases.json"), load("wording.json")
        validate(c, s)
        with self.assertRaises(ValueError):
            validate(c[:-1], s)
        test = copy.deepcopy(s)
        test["groups"][-1]["questions"][2] = c[0]["question"]
        with self.assertRaises(ValueError):
            validate(c, test)
        with self.assertRaises(ValueError):
            require(False, "unverified comparison")

    def test_non_compensatory(self):
        result = summarize([dict(id="V01",status="fail",checks=[dict(stop=True)]),
                            dict(id="V02",status="rejected",checks=[]),
                            dict(id="V18",status="manual",checks=[])], [], load("cases.json"))
        self.assertEqual(result["V"]["counts"][0], [0,2])
        self.assertEqual(result["V"]["manual"], 1)
        self.assertEqual(result["stop"], ["V01"])

    def test_first_attempt_ledger(self):
        report = load("results.json")
        for name, saved in report["inputs"].items():
            self.assertEqual(saved, digest(BASE / name))
        for run in report["builds"]:
            statuses = {uid:s for uid,s,_ in run["checks"]}
            self.assertEqual(len(statuses), 60)
            for axis in "RVT":
                group = [s for k,s in statuses.items() if k.startswith(axis)]
                self.assertEqual([group.count("pass"),20-group.count("manual")],
                                 run["summary"][axis]["counts"][0])
                for level in (1,2,3):
                    if axis == "V":
                        expected = {g["id"]:g["topic"] for g in load("wording.json")["groups"]}
                        flags = [grade_word(expected[uid],ids) for uid,l,ids in run["rules"] if l == level]
                        n = 20
                    else:
                        flags = [status == "pass" for uid,l,status,_,_ in run["transfers"]
                                 if l == level and uid.startswith(axis)]
                        n = 6
                    self.assertEqual(len(flags), n)
                    self.assertEqual([sum(flags),n],run["delivery"][axis][level-1][:2])


if __name__ == "__main__":
    unittest.main()
