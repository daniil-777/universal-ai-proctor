"""Prepare independent fixtures from blank public IRS PDFs with pypdf 6.4.
Supply fw9-original.pdf and f8822-original.pdf in the chosen output directory.
All inserted values are fictional numeric test tokens. No source files are distributed.
"""
from pathlib import Path
from hashlib import sha256
from collections import defaultdict
import xml.etree.ElementTree as ET
import sys, json
from pypdf import PdfReader, PdfWriter
base = Path(sys.argv[1])
manifest = []
split = sys.argv[2] if len(sys.argv)>2 else 'development'
groups = {'development':('fw9','f8822'),'holdout':('f4506t','f843'),'transfer':('f8821','f2848')}
for form in groups[split]:
    original = base / (form+'-original.pdf')
    reader = PdfReader(original)
    packet = reader.trailer['/Root']['/AcroForm'].get('/XFA',[])
    template = next((packet[i+1].get_object().get_data() for i in range(0,len(packet),2) if packet[i]=='template'),b'<template/>')
    xml = ET.fromstring(template)
    labels = defaultdict(set)
    for fld in xml.iterfind('.//{*}field'):
        for path in ('{*}caption/{*}value','{*}assist/{*}toolTip','{*}assist/{*}speak'):
            el = fld.find(path)
            label = ' '.join(''.join(el.itertext()).split()) if el is not None else ''
            if label:
                labels[fld.get('name')].add(label)
                break
    writer = PdfWriter(clone_from=reader)
    expected, values = [], {}
    for number, page in enumerate(reader.pages,1):
        for ref in page.get('/Annots',[]):
            obj = ref.get_object()
            if obj.get('/FT')!='/Tx' or obj.get('/F',0) & 35 or obj.get('/Ff',0)&8192:
                continue
            chunks, node = [], obj
            while node is not None:
                if node.get('/T'):
                    chunks.append(node['/T'])
                parent = node.get('/Parent')
                node = parent.get_object() if parent else None
            name = '.'.join(reversed(chunks))
            value = str(421 + len(expected)*17).zfill(6)[-int(obj.get('/MaxLen') or 12):]
            values[name] = value
            authored = labels[chunks[0].split('[')[0]]
            label = obj.get('/TU') or (next(iter(authored)) if len(authored)==1 else None)
            expected.append({'page':number,'label':label,'value':value})
    for page in writer.pages:
        if page.get('/Annots'):
            writer.update_page_form_field_values(page,values,auto_regenerate=False)
    output = form+'-filled.pdf'
    writer.write(base/output)
    manifest.append({'file':output,'originalSha256':sha256(original.read_bytes()).hexdigest(),'expected':expected})
(base/('field-gold.json' if split=='development' else 'field-gold-'+split+'.json')).write_text(json.dumps(manifest))
print([(row['file'],len(row['expected']),sum(bool(f['label']) for f in row['expected'])) for row in manifest])

