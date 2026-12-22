"""Offline tests for snapshot publication. Does not call AWS or NIFC."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

path=Path(__file__).resolve().parents[1]/"tools"/"archive_perimeters.py"
spec=importlib.util.spec_from_file_location("archive",path)
archive=importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)

class ArchiveTests(unittest.TestCase):
    def run_main(self,aws,query):
        with patch.object(archive,"aws",aws),patch.object(archive,"query",query),patch.object(sys,"argv",["archive_perimeters.py"]),contextlib.redirect_stdout(io.StringIO()):
            archive.main()

    def test_existing_snapshot_is_immutable(self):
        def aws(*args):
            key=args[args.index("--prefix")+1]
            return json.dumps({"Contents":[{"Key":key}]})
        def query(**kwargs): self.fail("Existing snapshot should skip NIFC")
        self.run_main(aws,query)

    def test_complete_capture(self):
        published=[]
        def aws(*args):
            if "list-objects-v2" in args: return "{}"
            self.assertIn("cp",args)
            payload=json.loads(Path(args[args.index("cp")+1]).read_text())
            self.assertEqual(payload["snapshot_date"],payload["captured_at"][:10])
            self.assertEqual(payload["features"][0]["properties"]["OBJECTID"],7)
            published.append(payload)
            return "uploaded"
        def query(**kwargs):
            if kwargs.get("returnIdsOnly")=="true": return {"objectIds":[7]}
            return {"features":[{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[-105,39],[-104,39],[-104,40],[-105,39]]]},"properties":{"OBJECTID":7}}]}
        self.run_main(aws,query)
        self.assertEqual(len(published),1)

    def test_incomplete_capture_refused(self):
        def aws(*args):
            if "list-objects-v2" in args: return "{}"
            self.fail("Incomplete snapshot must not upload")
        def query(**kwargs):
            return {"objectIds":[7]} if kwargs.get("returnIdsOnly")=="true" else {"features":[]}
        with self.assertRaisesRegex(RuntimeError,"changed during capture"):
            self.run_main(aws,query)

if __name__=="__main__": unittest.main()
