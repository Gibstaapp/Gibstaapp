import { describe, expect, it } from 'vitest';
import { parseBareBeerPrices } from '../src/beer/extract.ts';
import { flipbookLinks, flipbookPdf, pdfLinks } from '../src/beer/pdf.ts';
import { isNotBeer } from '../src/beer/not-beer.ts';

// Raised by Wolves' drink book: prices without "$", beers on page 57 of 62, shown as a heyzine flipbook.
const MENU = `TABLE OF CONTENT
NEXT GENERATION 17
THE BEERS 57
Non Spirited 15
THE BEERS  THE BEERS
Ketch "Hazy Conditions"
IPA  – 6.4% ABV
Cashmere, Mosaic, and Amarillo hops deliver juicy notes of pear, melon, and mango,
with oats and wheat creating a smooth, sweet finish balanced by modest bitterness. 8
Fall Brewing "Plenty for All"
Pilsner  – 4.8% ABV
Finest pilsner malt, Noble hops, lager yeast. Subtle bread crust malt  and herbal hop finish. 8
Bivouac "Albright"
Dry Pear Cider  – 6% ABV
Floral and crisp with notes of ripe pear, gentle tannins, and a touch of vanilla.  8
WINE  WINE
Albet i Noya, 2020
Rosado – 12% ABV
Refreshing and complex. 16
Indigenous  12.5% ABV 14`;

describe('menus without "$" and flipbooks', () => {
  it('reads the beers, not the contents page, cocktails, cider or wine', () => {
    expect(parseBareBeerPrices(MENU).map((p) => [p.item, p.price])).toEqual([['Ketch "Hazy Conditions" (IPA)', 8], ['Fall Brewing "Plenty for All" (Pilsner)', 8]]);
  });
  it('needs a beer heading', () => {
    expect(parseBareBeerPrices(MENU.replace(/THE BEERS/g, 'THE LIST'))).toEqual([]);
  });
  it('finds the PDF behind a flipbook link', () => {
    expect(flipbookLinks('<a href="https://heyzine.com/flip-book/7c7b20eafb.html#page/5">Menu</a>')).toEqual(['https://heyzine.com/flip-book/7c7b20eafb.html']);
    expect(flipbookPdf('src="https://cdnm.heyzine.com/files/uploaded/v3/7c7b-3.pdf-thumb.jpg" "https://cdnm.heyzine.com/files/uploaded/v3/7c7b-3.pdf"')).toBe('https://cdnm.heyzine.com/files/uploaded/v3/7c7b-3.pdf');
  });
  it('follows menu PDFs kept on a site builder, not other PDFs elsewhere', () => {
    const html = '<a href="https://img1.wsimg.com/x/drink-menu.pdf">Drinks</a><a href="https://img1.wsimg.com/x/annual.pdf">Menu report press</a><a href="https://other.org/form.pdf">Form</a>';
    expect(pdfLinks(html, 'https://bar.com/')).toEqual(['https://img1.wsimg.com/x/drink-menu.pdf']);
  });
  it('cider and mead are not beer', () => {
    expect(isNotBeer('Magners Irish Cider')).toBe(true);
    expect(isNotBeer('Aval Gold Cider')).toBe(true);
  });
});
