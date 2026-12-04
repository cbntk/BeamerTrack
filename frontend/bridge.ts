export interface DeckHandle {
  id: string;
  name: string;
}

export interface Slide {
  seconds: number;
  notes: string | null;
}

export interface Plan extends DeckHandle {
  pages: Slide[];
  totalSeconds: number | null;
  latexPages?: Slide[] | null;
  source: string;
  warnings: string[];
}

export interface AudienceState {
  id: string | null;
  page: number;
  black: boolean;
  split: boolean;
  revision: number;
}
