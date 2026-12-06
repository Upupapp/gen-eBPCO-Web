/**
 * The shared person-name fixture (names-1206/person-names.json, the
 * Esperanza standard the owner accepted; copied 6 Dec 2026). Server, portal
 * and app must all produce exactly these. Do not edit by hand: copy the
 * shared file again.
 */
export interface PersonNameCase {
  readonly in: { readonly first: string; readonly middle: string | null; readonly last: string; readonly suffix: string | null };
  readonly saved: { readonly first: string; readonly middle: string; readonly last: string; readonly suffix: string };
  readonly display: string;
  readonly sorted: string;
  readonly official: string;
}

export const PERSON_NAME_CASES: readonly PersonNameCase[] = [
 {
  "in": {
   "first": "Juan",
   "middle": "Santos",
   "last": "Dela Cruz",
   "suffix": "Jr."
  },
  "saved": {
   "first": "Juan",
   "middle": "Santos",
   "last": "Dela Cruz",
   "suffix": "Jr."
  },
  "display": "Juan S. Dela Cruz Jr.",
  "sorted": "Dela Cruz, Juan S. Jr.",
  "official": "JUAN SANTOS DELA CRUZ JR."
 },
 {
  "in": {
   "first": "Maria",
   "middle": "",
   "last": "Reyes",
   "suffix": ""
  },
  "saved": {
   "first": "Maria",
   "middle": "",
   "last": "Reyes",
   "suffix": ""
  },
  "display": "Maria Reyes",
  "sorted": "Reyes, Maria",
  "official": "MARIA REYES"
 },
 {
  "in": {
   "first": "MA. LUISA",
   "middle": "GARCIA",
   "last": "DE LOS SANTOS",
   "suffix": "III"
  },
  "saved": {
   "first": "Ma. Luisa",
   "middle": "Garcia",
   "last": "De Los Santos",
   "suffix": "III"
  },
  "display": "Ma. Luisa G. De Los Santos III",
  "sorted": "De Los Santos, Ma. Luisa G. III",
  "official": "MA. LUISA GARCIA DE LOS SANTOS III"
 },
 {
  "in": {
   "first": "john paul",
   "middle": "dela cruz",
   "last": "bautista",
   "suffix": "jr"
  },
  "saved": {
   "first": "John Paul",
   "middle": "Dela Cruz",
   "last": "Bautista",
   "suffix": "Jr."
  },
  "display": "John Paul D. Bautista Jr.",
  "sorted": "Bautista, John Paul D. Jr.",
  "official": "JOHN PAUL DELA CRUZ BAUTISTA JR."
 },
 {
  "in": {
   "first": "Mary Ann",
   "middle": "",
   "last": "de Guzman",
   "suffix": ""
  },
  "saved": {
   "first": "Mary Ann",
   "middle": "",
   "last": "de Guzman",
   "suffix": ""
  },
  "display": "Mary Ann de Guzman",
  "sorted": "de Guzman, Mary Ann",
  "official": "MARY ANN DE GUZMAN"
 },
 {
  "in": {
   "first": "ANNE-MARIE",
   "middle": "O'NEIL",
   "last": "SY",
   "suffix": "SR"
  },
  "saved": {
   "first": "Anne-Marie",
   "middle": "O'Neil",
   "last": "Sy",
   "suffix": "Sr."
  },
  "display": "Anne-Marie O. Sy Sr.",
  "sorted": "Sy, Anne-Marie O. Sr.",
  "official": "ANNE-MARIE O'NEIL SY SR."
 },
 {
  "in": {
   "first": "Pedro",
   "middle": "b",
   "last": "Penduko",
   "suffix": ""
  },
  "saved": {
   "first": "Pedro",
   "middle": "B.",
   "last": "Penduko",
   "suffix": ""
  },
  "display": "Pedro B. Penduko",
  "sorted": "Penduko, Pedro B.",
  "official": "PEDRO B. PENDUKO"
 },
 {
  "in": {
   "first": "  Jose   Rizal ",
   "middle": null,
   "last": " Mercado ",
   "suffix": null
  },
  "saved": {
   "first": "Jose Rizal",
   "middle": "",
   "last": "Mercado",
   "suffix": ""
  },
  "display": "Jose Rizal Mercado",
  "sorted": "Mercado, Jose Rizal",
  "official": "JOSE RIZAL MERCADO"
 },
 {
  "in": {
   "first": "Ramon",
   "middle": "Cruz",
   "last": "Magsaysay",
   "suffix": "iv"
  },
  "saved": {
   "first": "Ramon",
   "middle": "Cruz",
   "last": "Magsaysay",
   "suffix": "IV"
  },
  "display": "Ramon C. Magsaysay IV",
  "sorted": "Magsaysay, Ramon C. IV",
  "official": "RAMON CRUZ MAGSAYSAY IV"
 },
 {
  "in": {
   "first": "NIÑO",
   "middle": "",
   "last": "PEÑA",
   "suffix": ""
  },
  "saved": {
   "first": "Niño",
   "middle": "",
   "last": "Peña",
   "suffix": ""
  },
  "display": "Niño Peña",
  "sorted": "Peña, Niño",
  "official": "NIÑO PEÑA"
 }
];
