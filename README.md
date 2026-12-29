# DocShift — Document Studio

DocShift is a responsive Flask website for converting PDF files to editable Word documents and DOCX files to PDF. PDF text is extracted with PyMuPDF; DOCX-to-PDF conversion uses a local LibreOffice installation.

## Features

- PDF to DOCX, including selectable text from multi-page PDFs.
- DOCX to PDF using LibreOffice in headless mode.
- Drag-and-drop or browse for files, with client- and server-side extension and size checks.
- Converted files are returned directly as a no-cache download response instead of a persistent download URL.
- Source and converted files use a private, per-request temporary directory, removed after the response is sent or closed.
- The converted file streams to the client in chunks; the complete output is not held in application memory.
- Browser-measured upload percentage and upload speed, with a separate server-processing phase and a clearly labeled time estimate.
- A feedback form that stores the user's chosen display name, message, and UTC timestamp as JSON Lines in `feedback/comments.jsonl`.
- 20 MB upload limit and sanitized attachment filenames.
- Responsive frosted-glass interface with both converters accessible from the top navigation.
- Scanned/image-only PDFs are identified and reported clearly; OCR is not included.

## Requirements

- Python 3.10 or later.
- LibreOffice installed for Word-to-PDF conversion. The application looks for `soffice` on `PATH` and checks the standard Windows installation folders.

## Run on Windows (PowerShell)

From the project directory:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

Open [http://127.0.0.1:5097](http://127.0.0.1:5097). Port 5097 is used by default to avoid colliding with other local development servers. To check that the server is ready, visit [http://127.0.0.1:5097/health](http://127.0.0.1:5097/health). You can set a different port with `$env:PORT=5100` before running `python app.py`.

If PowerShell prevents environment activation, install dependencies with `.\.venv\Scripts\python.exe -m pip install -r requirements.txt`, then start with `.\.venv\Scripts\python.exe app.py`.

Install LibreOffice separately and ensure its `program` folder (containing `soffice.exe`) is on `PATH`, or install it in the standard `C:\Program Files\LibreOffice` directory. When it is unavailable, the Word-to-PDF endpoint returns a clear service-unavailable message rather than a fake conversion.

## Run tests

```powershell
python -m unittest discover -s tests -v
```

The test suite covers multi-page PDF text extraction, unreadable and textless PDFs, malformed DOCX files, empty and wrong-type uploads, direct conversion downloads and temporary-file cleanup, and the missing-LibreOffice response.

## Notes

- PDF-to-Word conversion retains extracted text and paragraph breaks, not the original page layout, fonts, or images.
- Image-only/scanned PDFs need OCR before their text can be converted; OCR is not part of this project.
- During conversion, the source and generated document exist briefly in an operating-system temporary directory. The generated document is streamed from disk in 64 KB chunks and the temporary directory is deleted after the download finishes or the response closes; there is no persistent converted-files directory or later download link. This is temporary disk use, not zero disk use.
- Feedback is appended to a local plain-text JSON Lines file. Names are display names supplied by the user, not verified account identities. The feedback file is excluded from Git; do not enter sensitive personal information in the form.
- This is a local development Flask application; do not expose it directly to the public internet without production-grade deployment, request throttling, and file-retention controls.

## Upload progress and estimates

The upload percentage and transfer speed come from the browser's actual upload events. Once the upload is complete, DocShift switches to a separate, indeterminate server-processing phase. Its remaining-time figure is an estimate based on file size; it is not a fabricated conversion percentage. The conversion libraries do not expose exact per-file processing progress.
