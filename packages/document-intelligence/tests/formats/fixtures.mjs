import { deflateRawSync, deflateSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';

const ns = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  package: 'http://schemas.openxmlformats.org/package/2006/relationships',
  x: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
};
const xml = (s) => '<?xml version="1.0" encoding="UTF-8"?>' + s;
const rels = (records) =>
  xml(
    '<Relationships xmlns="' +
      ns.package +
      '">' +
      records
        .map(
          ([id, type, target]) =>
            '<Relationship Id="' + id + '" Type="' + ns.r + '/' + type + '" Target="' + target + '"/>',
        )
        .join('') +
      '</Relationships>',
  );
const bundle = (content) =>
  zipSync(
    Object.fromEntries(
      Object.entries(content).map(([name, data]) => [name, typeof data === 'string' ? strToU8(data) : data]),
    ),
    { level: 6, mtime: new Date('2020-01-01T00:00:00Z') },
  );
const contentTypes = (main, kind, others = []) =>
  xml(
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
      [[main, kind], ...others]
        .map(([path, type]) => '<Override PartName="/' + path + '" ContentType="' + type + '"/>')
        .join('') +
      '</Types>',
  );
export function wordFixture(image) {
  const p = (s) => '<w:p><w:r><w:t>' + s + '</w:t></w:r></w:p>';
  const row = (values) =>
    '<w:tr>' +
    values.map((s) => '<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>' + p(s) + '</w:tc>').join('') +
    '</w:tr>';
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((s) => '<w:' + s + ' w:val="single" w:color="9CAAB6" w:sz="6"/>')
    .join('');
  const figure =
    '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="5300000" cy="1643000"/><wp:docPr id="1" name="Card" descr="Scanned insert"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Calibration card"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImage"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5300000" cy="1643000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const body =
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Optical inspection card</w:t></w:r></w:p>' +
    '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>' +
    borders +
    '</w:tblBorders></w:tblPr><w:tblGrid>' +
    '<w:gridCol w:w="3000"/>'.repeat(3) +
    '</w:tblGrid>' +
    row(['Stage', 'Action', 'Check']) +
    row(['Mount', 'Attach the lens', 'Lock mark visible']) +
    row(['Inspect', 'Inspect the surface', 'Record each scratch']) +
    '</w:tbl>' +
    (image ? figure : '') +
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="960" w:right="1080" w:bottom="960" w:left="1080"/></w:sectPr>';
  return bundle({
    '[Content_Types].xml': contentTypes(
      'word/document.xml',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    ),
    '_rels/.rels': rels([['r1', 'officeDocument', 'word/document.xml']]),
    'word/document.xml': xml(
      '<w:document xmlns:w="' +
        ns.w +
        '" xmlns:a="' +
        ns.a +
        '" xmlns:r="' +
        ns.r +
        '" xmlns:pic="' +
        ns.a.replace('/main', '/picture') +
        '" xmlns:wp="' +
        ns.a.replace('/main', '/wordprocessingDrawing') +
        '"><w:body>' +
        body +
        '</w:body></w:document>',
    ),
    ...(image && {
      'word/_rels/document.xml.rels': rels([['rImage', 'image', 'media/card.png']]),
      'word/media/card.png': image,
    }),
  });
}
export function slideFixture() {
  const geom = (x, y, cx, cy) =>
    '<a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>';
  const shape = (id, text) =>
    '<p:sp><p:nvSpPr><p:cNvPr id="' +
    id +
    '" name="Task ' +
    id +
    '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>' +
    geom(id === 2 ? 550000 : 5150000, 1700000, 3400000, 1320000) +
    '<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="173C52"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en" sz="2250"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>' +
    text +
    '</a:t></a:r></a:p></p:txBody></p:sp>';
  const connector =
    '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="4" name="Flow"/><p:cNvCxnSpPr><a:stCxn id="2" idx="3"/><a:endCxn id="3" idx="1"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr>' +
    geom(3950000, 2360000, 1200000, 0) +
    '<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="38000"><a:solidFill><a:srgbClr val="0A7465"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>';
  const group =
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  const slide = (content) =>
    xml(
      '<p:sld xmlns:p="' +
        ns.p +
        '" xmlns:a="' +
        ns.a +
        '"><p:cSld><p:spTree>' +
        group +
        content +
        '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>',
    );
  const slides = [
    { name: 'slide12', content: shape(2, 'Mount the lens') + shape(3, 'Inspect the surface') + connector },
    { name: 'slide2', content: shape(2, 'Save the record') },
  ];
  const master = 'ppt/slideMasters/slideMaster1.xml',
    layout = 'ppt/slideLayouts/slideLayout1.xml',
    theme = 'ppt/theme/theme1.xml';
  const templateAttrs = 'xmlns:p="' + ns.p + '" xmlns:a="' + ns.a + '" xmlns:r="' + ns.r + '"';
  const style = (name, color) => '<a:' + name + '><a:srgbClr val="' + color + '"/></a:' + name + '>';
  const palette = {
    dk1: '10232D',
    lt1: 'FFFFFF',
    dk2: '173C52',
    lt2: 'EFF4F4',
    accent1: '0A7465',
    accent2: '476A8A',
    accent3: '986829',
    accent4: '6D6B9B',
    accent5: '799299',
    accent6: '9CAAB6',
    hlink: '116677',
    folHlink: '693C72',
  };
  const fonts = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const styles =
    '<a:fmtScheme name="Cueveris"><a:fillStyleLst>' +
    fill.repeat(3) +
    '</a:fillStyleLst><a:lnStyleLst>' +
    ('<a:ln w="12700">' + fill + '</a:ln>').repeat(3) +
    '</a:lnStyleLst><a:effectStyleLst>' +
    '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) +
    '</a:effectStyleLst><a:bgFillStyleLst>' +
    fill.repeat(3) +
    '</a:bgFillStyleLst></a:fmtScheme>';
  const types = slides
    .map((s) => [
      'ppt/slides/' + s.name + '.xml',
      'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
    ])
    .concat([
      [master, 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml'],
      [layout, 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml'],
      [theme, 'application/vnd.openxmlformats-officedocument.theme+xml'],
    ]);
  return bundle({
    '[Content_Types].xml': contentTypes(
      'ppt/presentation.xml',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
      types,
    ),
    '_rels/.rels': rels([['r1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': xml(
      '<p:presentation xmlns:p="' +
        ns.p +
        '" xmlns:r="' +
        ns.r +
        '"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rMaster"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="300" r:id="r1"/><p:sldId id="301" r:id="r2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    ),
    'ppt/_rels/presentation.xml.rels': rels([
      ['rMaster', 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ...slides.map((s, i) => ['r' + (i + 1), 'slide', 'slides/' + s.name + '.xml']),
    ]),
    [master]: xml(
      '<p:sldMaster ' +
        templateAttrs +
        '><p:cSld><p:spTree>' +
        group +
        '</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rLayout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>',
    ),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([
      ['rLayout', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rTheme', 'theme', '../theme/theme1.xml'],
    ]),
    [layout]: xml(
      '<p:sldLayout ' +
        templateAttrs +
        ' type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>' +
        group +
        '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>',
    ),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([
      ['rMaster', 'slideMaster', '../slideMasters/slideMaster1.xml'],
    ]),
    [theme]: xml(
      '<a:theme xmlns:a="' +
        ns.a +
        '" name="Cueveris"><a:themeElements><a:clrScheme name="Cueveris">' +
        Object.entries(palette)
          .map(([name, color]) => style(name, color))
          .join('') +
        '</a:clrScheme><a:fontScheme name="Cueveris"><a:majorFont>' +
        fonts +
        '</a:majorFont><a:minorFont>' +
        fonts +
        '</a:minorFont></a:fontScheme>' +
        styles +
        '</a:themeElements></a:theme>',
    ),
    ...Object.fromEntries(
      slides.map((s) => [
        'ppt/slides/_rels/' + s.name + '.xml.rels',
        rels([['rLayout', 'slideLayout', '../slideLayouts/slideLayout1.xml']]),
      ]),
    ),
    ...Object.fromEntries(slides.map((s) => ['ppt/slides/' + s.name + '.xml', slide(s.content)])),
  });
}
export const bpmnFixture = xml(
  '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" targetNamespace="urn:cueveris:sample">' +
    '<process id="inspection" isExecutable="false"><manualTask id="inspect" name="Inspect the surface"/><exclusiveGateway id="gate" name="Scratch visible?"/><manualTask id="replace" name="Replace the lens"/><manualTask id="pack" name="Pack the lens"/><sequenceFlow id="f1" sourceRef="inspect" targetRef="gate"/><sequenceFlow id="f2" name="Yes" sourceRef="gate" targetRef="replace"/><sequenceFlow id="f3" name="No" sourceRef="gate" targetRef="pack"/></process>' +
    '<bpmndi:BPMNDiagram id="d"><bpmndi:BPMNPlane id="plane" bpmnElement="inspection">' +
    [
      ['inspect', 40, 120, 145, 80],
      ['gate', 250, 135, 50, 50],
      ['replace', 385, 45, 145, 80],
      ['pack', 385, 200, 145, 80],
    ]
      .map(
        ([id, x, y, w, h]) =>
          '<bpmndi:BPMNShape id="' +
          id +
          'Shape" bpmnElement="' +
          id +
          '"><dc:Bounds x="' +
          x +
          '" y="' +
          y +
          '" width="' +
          w +
          '" height="' +
          h +
          '"/></bpmndi:BPMNShape>',
      )
      .join('') +
    [
      [
        'f1',
        [
          [185, 160],
          [250, 160],
        ],
      ],
      [
        'f2',
        [
          [275, 135],
          [275, 85],
          [385, 85],
        ],
      ],
      [
        'f3',
        [
          [275, 185],
          [275, 240],
          [385, 240],
        ],
      ],
    ]
      .map(
        ([id, points]) =>
          '<bpmndi:BPMNEdge id="' +
          id +
          'Edge" bpmnElement="' +
          id +
          '">' +
          points.map(([x, y]) => '<di:waypoint x="' + x + '" y="' + y + '"/>').join('') +
          '</bpmndi:BPMNEdge>',
      )
      .join('') +
    '</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></definitions>',
);
export function drawioFixture() {
  const box = (id, text, x) =>
    '<mxCell id="' +
    id +
    '" value="' +
    text +
    '" style="rounded=1;fillColor=#173c52;fontColor=#ffffff;fontSize=18;" vertex="1" parent="1"><mxGeometry x="' +
    x +
    '" y="100" width="180" height="72" as="geometry"/></mxCell>';
  const graph =
    '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
    box('a', 'Mount lens', 50) +
    box('b', 'Inspect surface', 300) +
    '<mxCell id="e" edge="1" source="a" target="b" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>';
  return (
    '<mxfile><diagram name="Inspection">' +
    deflateRawSync(encodeURIComponent(graph)).toString('base64') +
    '</diagram></mxfile>'
  );
}
export function workbookFixture() {
  return bundle({
    '[Content_Types].xml': contentTypes(
      'xl/workbook.xml',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
    ),
    '_rels/.rels': rels([['r1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': xml(
      '<workbook xmlns="' +
        ns.x +
        '" xmlns:r="' +
        ns.r +
        '"><sheets><sheet name="Station" sheetId="8" r:id="r1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': rels([['r1', 'worksheet', 'worksheets/sheet8.xml']]),
    'xl/sharedStrings.xml': xml('<sst xmlns="' + ns.x + '"><si><t>Inspect lens</t></si></sst>'),
    'xl/worksheets/sheet8.xml': xml(
      '<worksheet xmlns="' +
        ns.x +
        '"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Stage</t></is></c><c r="C1" t="inlineStr"><is><t>Check</t></is></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2"><f>2+2</f><v>4</v></c></row></sheetData></worksheet>',
    ),
  });
}
export const odtFixture = () =>
  bundle({
    'content.xml': xml(
      '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h>Inspection</text:h><text:list><text:list-item><text:p>Mount the lens</text:p></text:list-item></text:list></office:text></office:body></office:document-content>',
    ),
  });

/** Two deflated grayscale IFDs. The second stores rotated pixels plus TIFF orientation 6. */
export function tiffFixture(scan) {
  const { width: w, height: h, gray } = scan,
    rotated = Buffer.alloc(gray.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rotated[(w - 1 - x) * h + y] = gray[y * w + x];
  const images = [deflateSync(gray), deflateSync(rotated)],
    count = 10,
    directoryBytes = 2 + count * 12 + 4;
  const ifds = [8, 8 + directoryBytes],
    strips = [8 + 2 * directoryBytes, 8 + 2 * directoryBytes + images[0].length];
  const output = Buffer.alloc(strips[1] + images[1].length);
  output.write('II');
  output.writeUInt16LE(42, 2);
  output.writeUInt32LE(8, 4);
  for (let i = 0; i < 2; i++) {
    const tags = [
      [256, 4, i ? h : w],
      [257, 4, i ? w : h],
      [258, 3, 8],
      [259, 3, 8],
      [262, 3, 1],
      [273, 4, strips[i]],
      [274, 3, i ? 6 : 1],
      [277, 3, 1],
      [278, 4, i ? w : h],
      [279, 4, images[i].length],
    ];
    const offset = ifds[i];
    output.writeUInt16LE(tags.length, offset);
    for (const [j, [tag, type, value]] of tags.entries()) {
      const p = offset + 2 + j * 12;
      output.writeUInt16LE(tag, p);
      output.writeUInt16LE(type, p + 2);
      output.writeUInt32LE(1, p + 4);
      if (type === 4) output.writeUInt32LE(value, p + 8);
      else output.writeUInt16LE(value, p + 8);
    }
    output.writeUInt32LE(i ? 0 : ifds[1], offset + 2 + count * 12);
    images[i].copy(output, strips[i]);
  }
  return output;
}

/** Three small, real PDF pages: native text; a raster scan; native text plus a raster figure. */
export function mixedPdf(scan) {
  const chunks = [],
    offsets = [0];
  let length = 0;
  function append(s) {
    const b = Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1');
    chunks.push(b);
    length += b.length;
  }
  function obj(id, s) {
    offsets[id] = length;
    append(id + ' 0 obj\n');
    append(s);
    append('\nendobj\n');
  }
  function stream(id, data, dict = '') {
    const b = Buffer.isBuffer(data) ? data : Buffer.from(data, 'latin1');
    obj(
      id,
      Buffer.concat([
        Buffer.from('<< /Length ' + b.length + ' ' + dict + ' >>\nstream\n'),
        b,
        Buffer.from('\nendstream'),
      ]),
    );
  }
  append('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>');
  for (let i = 3; i <= 5; i++)
    obj(
      i,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 6 0 R >> /XObject << /Im 7 0 R >> >> /Contents ' +
        (i + 5) +
        ' 0 R >>',
    );
  obj(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  stream(
    7,
    deflateSync(scan.gray),
    '/Type /XObject /Subtype /Image /Width ' +
      scan.width +
      ' /Height ' +
      scan.height +
      ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode',
  );
  const text = (x, y, s) => 'BT /F1 16 Tf ' + x + ' ' + y + ' Td (' + s + ') Tj ET\n';
  stream(8, text(40, 715, '1. Mount the lens') + text(40, 680, '2. Inspect the surface'));
  stream(9, 'q 540 0 0 180 30 500 cm /Im Do Q');
  stream(
    10,
    text(40, 730, 'Read the calibration insert before you release the cleaned optical unit.') +
      'q 500 0 0 167 40 420 cm /Im Do Q',
  );
  const xref = length;
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return Buffer.concat(chunks);
}
