"""Regenerate selection.pdf with python -B testkit/fixtures/selection.py (ReportLab)."""
from pathlib import Path

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen.canvas import Canvas


def generate(path):
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    pdf = Canvas(str(path), pagesize=(480, 500), invariant=1, pageCompression=0)
    # No document language. Coordinates in the scenarios measure down from the top.
    pdf.setFont("Courier", 20)  # 12 pt per glyph
    for y, line in [(90, "ALPHA one two BRAVO red blue DELTA"),
                    (140, "NORTH amber SOUTH"),
                    (182, "SHORT line"),
                    (224, "NEXT river")]:
        pdf.drawString(30, 500 - y, line)
    pdf.setFont("STSong-Light", 20)
    pdf.drawString(30, 214, "春风吹过山谷")
    pdf.drawString(30, 170, "中文 PDF 混排")
    pdf.setFont("Courier", 20)
    pdf.drawString(30, 80, "DISTANT paragraph")
    pdf.showPage()
    pdf.setFont("Courier", 20)
    pdf.drawString(30, 410, "SECOND island")
    pdf.save()


if __name__ == "__main__":
    generate(Path(__file__).with_suffix(".pdf"))
