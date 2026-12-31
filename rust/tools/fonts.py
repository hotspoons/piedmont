"""The fonts of the menu's three looks, cut down to what the menu writes: one way of drawing each instead of all of them, and no letters but those of
western Europe. What is not among them is written in the usual font (letters.rs), so nothing is lost but its look.
  uv run --with 'fonttools==4.60.1' rust/tools/fonts.py <a folder with the whole fonts>
The folder has, under these names, the files of github.com/google/fonts: ofl/archivo/Archivo[wdth,wght].ttf as Archivo.ttf, ofl/fraunces/Fraunces[SOFT,WONK,opsz,wght].ttf
as Fraunces.ttf, ofl/leaguegothic/LeagueGothic[wdth].ttf as LeagueGothic.ttf, and ofl/barlowcondensed/BarlowCondensed-Medium.ttf and -SemiBold.ttf. All are under the SIL
Open Font License, and none of them reserves its name; their licences are beside what this writes (crates/view/fonts)."""
import gzip, os, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'crates', 'view', 'fonts')
LETTERS = [*range(0x20, 0x7f), *range(0xa0, 0x100), *map(ord, '–—‘’“”…•×←→↑↓')]
CUTS = [
    ('Fraunces.ttf', 'Fraunces-Title.ttf', {'opsz': 144, 'wght': 800, 'SOFT': 0, 'WONK': 0}),
    ('Fraunces.ttf', 'Fraunces-Text.ttf', {'opsz': 24, 'wght': 600, 'SOFT': 0, 'WONK': 0}),
    ('Archivo.ttf', 'Archivo-Broad.ttf', {'wdth': 125, 'wght': 850}),
    ('Archivo.ttf', 'Archivo-Firm.ttf', {'wdth': 118, 'wght': 650}),
    ('Archivo.ttf', 'Archivo-Even.ttf', {'wdth': 105, 'wght': 480}),
    ('LeagueGothic.ttf', 'LeagueGothic.ttf', {'wdth': 100}),
    ('BarlowCondensed-Medium.ttf', 'BarlowCondensed-Medium.ttf', None),
    ('BarlowCondensed-SemiBold.ttf', 'BarlowCondensed-SemiBold.ttf', None),
]
o = subset.Options()
o.layout_features, o.hinting, o.notdef_outline, o.name_IDs, o.glyph_names = ['kern', 'liga', 'ccmp', 'locl', 'mark'], False, True, [0, 1, 2, 13, 14], False
sizes = []
for whole, name, at in CUTS:
    f = TTFont(os.path.join(sys.argv[1], whole), recalcTimestamp=False)
    if at: f = instancer.instantiateVariableFont(f, at)
    s = subset.Subsetter(o)
    s.populate(unicodes=LETTERS)
    s.subset(f)
    f.save(os.path.join(OUT, name))
    b = open(os.path.join(OUT, name), 'rb').read()
    sizes.append((len(b), len(gzip.compress(b, 9))))
    print(f'{name}: {len(b) / 1024:.1f} KB, {sizes[-1][1] / 1024:.1f} KB compressed')
print(f'together {sum(s[0] for s in sizes) / 1024:.0f} KB, {sum(s[1] for s in sizes) / 1024:.0f} KB compressed')
