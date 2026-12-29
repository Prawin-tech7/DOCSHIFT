import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

from docx import Document
from docx.opc.exceptions import PackageNotFoundError
from lxml.etree import XMLSyntaxError


def find_libreoffice() -> str | None:
    executable = shutil.which("soffice") or shutil.which("libreoffice")
    if executable:
        return executable
    if os.name == "nt":
        candidates = [
            Path(os.environ.get("PROGRAMFILES", "")) / "LibreOffice/program/soffice.exe",
            Path(os.environ.get("PROGRAMFILES(X86)", "")) / "LibreOffice/program/soffice.exe",
        ]
        return next((str(path) for path in candidates if path.is_file()), None)
    return None


def convert_word_to_pdf(input_path: Path, output_path: Path) -> None:
    """Convert a validated DOCX to PDF using a local LibreOffice installation."""
    try:
        with zipfile.ZipFile(input_path) as package:
            required_files = {"[Content_Types].xml", "word/document.xml"}
            if not required_files.issubset(package.namelist()):
                raise ValueError("This file is not a valid or readable DOCX document.")
            if sum(item.file_size for item in package.infolist()) > 100 * 1024 * 1024:
                raise ValueError("The uncompressed Word document is too large to convert.")
            if package.testzip():
                raise ValueError("This file is not a valid or readable DOCX document.")
        Document(input_path)
    except (PackageNotFoundError, OSError, ValueError, zipfile.BadZipFile, KeyError, XMLSyntaxError) as error:
        raise ValueError("This file is not a valid or readable DOCX document.") from error

    executable = find_libreoffice()
    if executable is None:
        raise RuntimeError(
            "LibreOffice was not found. Install it and ensure soffice is on PATH."
        )

    with tempfile.TemporaryDirectory(prefix="docx-to-pdf-") as temp_dir:
        temp_path = Path(temp_dir)
        output_dir = temp_path / "output"
        profile_dir = temp_path / "profile"
        output_dir.mkdir()
        try:
            subprocess.run(
                [
                    executable,
                    "--headless",
                    f"-env:UserInstallation={profile_dir.as_uri()}",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    str(output_dir),
                    str(input_path),
                ],
                check=True,
                capture_output=True,
                text=True,
                timeout=120,
            )
        except subprocess.TimeoutExpired as error:
            raise RuntimeError("The document conversion timed out. Please try a smaller file.") from error
        except (subprocess.CalledProcessError, OSError) as error:
            raise RuntimeError("LibreOffice could not convert this document to PDF.") from error

        generated_pdf = output_dir / f"{input_path.stem}.pdf"
        if not generated_pdf.is_file() or generated_pdf.stat().st_size == 0:
            raise RuntimeError("LibreOffice did not produce a PDF. Please check the document.")
        shutil.move(str(generated_pdf), output_path)
