from pathlib import Path

import fitz
from docx import Document
from docx.shared import Inches, Pt


def convert_pdf_to_word(input_path: Path, output_path: Path) -> None:
    """Extract selectable PDF text into a simply formatted Word document."""
    try:
        pdf = fitz.open(input_path)
    except (fitz.FileDataError, OSError) as error:
        raise ValueError("This file is not a valid or readable PDF.") from error

    with pdf:
        if pdf.is_encrypted:
            raise ValueError("This PDF is password-protected and cannot be converted.")
        if pdf.page_count == 0:
            raise ValueError("This PDF has no pages to convert.")

        document = Document()
        section = document.sections[0]
        section.top_margin = Inches(0.7)
        section.bottom_margin = Inches(0.7)
        extracted_any_text = False

        for page_number, page in enumerate(pdf, start=1):
            blocks = page.get_text("blocks", sort=True)
            page_text = [block[4].strip() for block in blocks if block[4].strip()]
            if page_text:
                extracted_any_text = True
            for block_text in page_text:
                for paragraph_text in block_text.splitlines():
                    if paragraph_text.strip():
                        paragraph = document.add_paragraph()
                        paragraph.paragraph_format.space_after = Pt(5)
                        paragraph.add_run(paragraph_text.strip())
            if page_number < pdf.page_count and page_text:
                document.add_page_break()

        if not extracted_any_text:
            raise ValueError(
                "No selectable text was found. This may be a scanned PDF; OCR is not included."
            )
        document.save(output_path)
