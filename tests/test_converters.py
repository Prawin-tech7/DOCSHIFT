import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import fitz
from docx import Document

from app import MAX_UPLOAD_BYTES, create_app
from services.pdf_converter import convert_pdf_to_word
from services.word_converter import convert_word_to_pdf, find_libreoffice


def create_pdf(*pages):
    buffer = io.BytesIO()
    document = fitz.open()
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 72), text)
    document.save(buffer)
    document.close()
    buffer.seek(0)
    return buffer


def create_docx():
    buffer = io.BytesIO()
    document = Document()
    document.add_paragraph("A sample Word document.")
    document.save(buffer)
    buffer.seek(0)
    return buffer


class ConverterTests(unittest.TestCase):
    def test_pdf_to_word_preserves_text_across_pages(self):
        with tempfile.TemporaryDirectory() as directory:
            input_path = Path(directory) / "input.pdf"
            output_path = Path(directory) / "output.docx"
            input_path.write_bytes(create_pdf("First page text", "Second page text").getvalue())

            convert_pdf_to_word(input_path, output_path)
            result = Document(output_path)

            self.assertIn("First page text", "\n".join(p.text for p in result.paragraphs))
            self.assertIn("Second page text", "\n".join(p.text for p in result.paragraphs))

    def test_pdf_to_word_rejects_corrupted_and_textless_pdf(self):
        with tempfile.TemporaryDirectory() as directory:
            input_path = Path(directory) / "input.pdf"
            output_path = Path(directory) / "output.docx"
            input_path.write_bytes(b"not a PDF")
            with self.assertRaisesRegex(ValueError, "valid or readable PDF"):
                convert_pdf_to_word(input_path, output_path)

            document = fitz.open()
            document.new_page()
            document.save(input_path)
            document.close()
            with self.assertRaisesRegex(ValueError, "No selectable text"):
                convert_pdf_to_word(input_path, output_path)

    def test_word_converter_reports_missing_libreoffice(self):
        with tempfile.TemporaryDirectory() as directory:
            input_path = Path(directory) / "input.docx"
            output_path = Path(directory) / "output.pdf"
            input_path.write_bytes(create_docx().getvalue())
            with patch("services.word_converter.find_libreoffice", return_value=None):
                with self.assertRaisesRegex(RuntimeError, "LibreOffice was not found"):
                    convert_word_to_pdf(input_path, output_path)

    def test_word_converter_rejects_invalid_docx(self):
        with tempfile.TemporaryDirectory() as directory:
            input_path = Path(directory) / "input.docx"
            output_path = Path(directory) / "output.pdf"
            input_path.write_bytes(b"not a DOCX")
            with self.assertRaisesRegex(ValueError, "valid or readable DOCX"):
                convert_word_to_pdf(input_path, output_path)

    @unittest.skipUnless(find_libreoffice(), "LibreOffice is not installed")
    def test_word_to_pdf_produces_a_readable_pdf(self):
        with tempfile.TemporaryDirectory() as directory:
            input_path = Path(directory) / "input.docx"
            output_path = Path(directory) / "output.pdf"
            input_path.write_bytes(create_docx().getvalue())

            convert_word_to_pdf(input_path, output_path)

            self.assertTrue(output_path.is_file())
            self.assertTrue(output_path.read_bytes().startswith(b"%PDF-"))


class FlaskAppTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.app = create_app({
            "TESTING": True,
            "FEEDBACK_FILE": self.root / "feedback" / "comments.jsonl",
        })
        self.client = self.app.test_client()

    def tearDown(self):
        self.temp.cleanup()

    def post_conversion_without_persistent_files(self, endpoint, data):
        real_temporary_directory = tempfile.TemporaryDirectory
        temporary_directories = []

        def create_temporary_directory(*, prefix):
            temporary_directory = real_temporary_directory(prefix=prefix, dir=self.root)
            temporary_directories.append(temporary_directory)
            return temporary_directory

        with patch("app.tempfile.TemporaryDirectory", side_effect=create_temporary_directory):
            response = self.client.post(endpoint, data=data)
            response_data = response.get_data()
            response.close()

        self.assertGreaterEqual(len(temporary_directories), 1)
        self.assertTrue(all(not Path(directory.name).exists() for directory in temporary_directories))
        return response, response_data

    def test_home_and_health(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["status"], "ok")

    def test_empty_invalid_and_wrong_type_uploads(self):
        empty = self.client.post("/convert/pdf-to-word", data={})
        self.assertEqual(empty.status_code, 400)
        self.assertIn("Choose a file", empty.json["error"])

        zero_byte = self.client.post(
            "/convert/pdf-to-word",
            data={"file": (io.BytesIO(b""), "empty.pdf")},
        )
        self.assertEqual(zero_byte.status_code, 400)
        self.assertIn("empty", zero_byte.json["error"])

        wrong_type = self.client.post(
            "/convert/pdf-to-word",
            data={"file": (io.BytesIO(b"no"), "wrong.docx")},
        )
        self.assertEqual(wrong_type.status_code, 400)

        corrupted = self.client.post(
            "/convert/pdf-to-word",
            data={"file": (io.BytesIO(b"invalid"), "bad.pdf")},
        )
        self.assertEqual(corrupted.status_code, 400)

    def test_upload_size_limit(self):
        response = self.client.post(
            "/convert/pdf-to-word",
            data={"file": (io.BytesIO(b"x" * (MAX_UPLOAD_BYTES + 1)), "large.pdf")},
        )
        self.assertEqual(response.status_code, 413)

    def test_pdf_upload_streams_downloadable_docx_then_removes_temporary_files(self):
        response, response_data = self.post_conversion_without_persistent_files(
            "/convert/pdf-to-word",
            data={"file": (create_pdf("Hello from PDF"), "my report.pdf")},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="my_report.docx"')
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertTrue(response_data.startswith(b"PK"))

    def test_word_upload_reports_missing_libreoffice_and_removes_temporary_files(self):
        real_temporary_directory = tempfile.TemporaryDirectory
        temporary_directories = []

        def create_temporary_directory(*, prefix):
            temporary_directory = real_temporary_directory(prefix=prefix, dir=self.root)
            temporary_directories.append(temporary_directory)
            return temporary_directory

        with patch("app.tempfile.TemporaryDirectory", side_effect=create_temporary_directory):
            with patch("app.convert_word_to_pdf", side_effect=RuntimeError("LibreOffice was not found.")):
                response = self.client.post(
                    "/convert/word-to-pdf",
                    data={"file": (create_docx(), "my report.docx")},
                )
        response_data = response.get_json()
        response.close()

        self.assertEqual(len(temporary_directories), 1)
        self.assertFalse(Path(temporary_directories[0].name).exists())
        self.assertEqual(response.status_code, 503)
        self.assertIn("LibreOffice", response_data["error"])

    @unittest.skipUnless(find_libreoffice(), "LibreOffice is not installed")
    def test_word_upload_streams_downloadable_pdf_then_removes_temporary_files(self):
        response, response_data = self.post_conversion_without_persistent_files(
            "/convert/word-to-pdf",
            data={"file": (create_docx(), "my report.docx")},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="my_report.pdf"')
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertTrue(response_data.startswith(b"%PDF-"))

    def test_converted_files_have_no_persistent_download_endpoint(self):
        self.assertEqual(self.client.get("/download/not-a-token.pdf").status_code, 404)

    def test_feedback_is_saved_with_name_and_utc_timestamp(self):
        response = self.client.post(
            "/feedback",
            data={"name": "  Alex  ", "message": "  Nice converter!  "},
        )
        second_response = self.client.post(
            "/feedback",
            data={"name": "Jamie", "message": "The two-way navigation is clear."},
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(second_response.status_code, 201)
        feedback_file = Path(self.app.config["FEEDBACK_FILE"])
        entries = [json.loads(line) for line in feedback_file.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(len(entries), 2)
        entry = entries[0]
        self.assertEqual(entry["name"], "Alex")
        self.assertEqual(entry["message"], "Nice converter!")
        self.assertTrue(entry["created_at"].endswith("+00:00"))
        self.assertEqual(entries[1]["name"], "Jamie")

    def test_feedback_requires_valid_name_and_message(self):
        response = self.client.post("/feedback", data={"name": "", "message": "Hello"})
        self.assertEqual(response.status_code, 400)
        response = self.client.post("/feedback", data={"name": "Alex", "message": " "})
        self.assertEqual(response.status_code, 400)
        response = self.client.post(
            "/feedback",
            data={"name": "Alex", "message": "x" * 1001},
        )
        self.assertEqual(response.status_code, 400)
        response = self.client.post(
            "/feedback",
            data={"name": "Alex", "message": "x" * 9000},
        )
        self.assertEqual(response.status_code, 413)


if __name__ == "__main__":
    unittest.main()
