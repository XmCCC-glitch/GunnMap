/** A visual transcription of a dated school reference, separate from verified room routes. */
export interface EvacuationDiagram {
  publisher: string;
  publishedOn: string;
  sourceUrl: string;
  status: 'reference_redraw';
  note: string;
  zones: {number: number; name: string; color: string; buildings: string[]}[];
}

export interface SchoolEvacuationReference {
  publisher: string;
  publishedOn: string;
  sourceUrl: string;
  sourceFile: string;
  sourceSha256: string;
  areasFromWrittenNotice: EvacuationDiagram['zones'];
  rendering: {status: 'reference_redraw'; overlayFile: string; imageSize: [number, number]; note: string};
}
