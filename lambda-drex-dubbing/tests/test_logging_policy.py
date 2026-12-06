"""Regression checks for the CloudFormation policy granting Lambda log access."""
import fnmatch
import re
import unittest
from pathlib import Path


class LoggingPolicyTest(unittest.TestCase):
    def test_log_stream_arn_matches_only_the_dubbing_group(self):
        template = (Path(__file__).resolve().parents[1] / "template.yaml").read_text()
        group = re.search(
            r"(?ms)^  DubbingLogGroup:\n.*?^      LogGroupName: !Sub '([^']+)'",
            template,
        )
        statement = re.search(
            r"(?ms)^              - Sid: WriteLambdaLogs\n(.*?)(?=^              - Sid:)",
            template,
        )
        self.assertIsNotNone(group)
        self.assertIsNotNone(statement)
        self.assertIn("- logs:CreateLogStream", statement.group(1))
        self.assertIn("- logs:PutLogEvents", statement.group(1))
        resource = re.search(r"Resource: !Sub '([^']+)'", statement.group(1))
        self.assertIsNotNone(resource)
        values = {
            "AWS::Partition": "aws",
            "AWS::Region": "us-east-1",
            "AWS::AccountId": "002493750027",
            "AWS::StackName": "drex-dubbing",
        }

        def substitute(value, replacements):
            return re.sub(r"\$\{([^}]+)\}", lambda m: replacements[m.group(1)], value)

        values["DubbingLogGroup"] = substitute(group.group(1), values)
        pattern = substitute(resource.group(1), values)
        stream = "arn:aws:logs:us-east-1:002493750027:log-group:/aws/lambda/drex-dubbing-drex-dubbing:log-stream:2026/12/06/[$LATEST]example"
        unrelated = "arn:aws:logs:us-east-1:002493750027:log-group:/aws/lambda/other:log-stream:example"
        # IAM '*' matches literal '[' as well; fnmatch treats it as a character class
        # only in the pattern, not in the resource ARN.
        self.assertTrue(fnmatch.fnmatchcase(stream, pattern))
        self.assertFalse(fnmatch.fnmatchcase(unrelated, pattern))
        self.assertEqual(pattern, "arn:aws:logs:us-east-1:002493750027:log-group:/aws/lambda/drex-dubbing-drex-dubbing:log-stream:*")


if __name__ == "__main__":
    unittest.main()
