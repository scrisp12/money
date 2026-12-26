import csv
q = lambda s: "'" + s.replace("'", "''") + "'"
with open('csv/split_presets.csv', encoding='utf-8-sig') as f, open('presets.sql', 'w') as out:
    for r in csv.DictReader(f):
        out.write(f"INSERT OR REPLACE INTO split_presets VALUES({q(r['preset'])},{q(r['person'])},{float(r['pct'])});\n")
