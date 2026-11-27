import { LguSettingsResponse } from './lgu-settings.model';
import { writeLguState } from './lgu-state';
import { DEFAULT_LGU_SETTINGS } from './lgu-settings.model';

/**
 * Spec helpers: put an LGU in place without HTTP. `installCastilla()` loads
 * the Castilla preset (ebpco-api lgu-presets/castilla/preset.json), which is
 * what this deployment showed before the settings existed; `installLgu()`
 * any other. Both write the shared state the `LguSettings` store and the
 * domain functions read. Seal and photo are left unset (no fetch).
 *
 * Imported by specs only.
 */

export const CASTILLA_TEST_BARANGAYS: readonly string[] = [
  'Amomonting',
  'Bagalayag',
  'Bagong Sirang',
  'Bonga',
  'Buenavista',
  'Burabod',
  'Caburacan',
  'Canjela',
  'Cogon',
  'Cumadcad',
  'Dangcalan',
  'Dinapa',
  'La Union',
  'Libtong',
  'Loreto',
  'Macalaya',
  'Maracabac',
  'Mayon',
  'Maypangi',
  'Milagrosa',
  'Miluya',
  'Monte Carmelo',
  'Oras',
  'Pandan',
  'Poblacion',
  'Quirapi',
  'Saclayan',
  'Salvacion',
  'San Isidro',
  'San Rafael',
  'San Roque',
  'San Vicente',
  'Sogoy',
  'Tomalaytay',
];

export const CASTILLA_TEST_SETTINGS: LguSettingsResponse = {
  configured: true,
  systemName: 'eBPCO',
  tagline: 'Electronic Building Permit and Certificate of Occupancy',
  shortCode: 'CAS',
  lgu: {
    psgcCode: '056206000',
    name: 'Castilla',
    kind: 'municipality',
    officialName: 'Municipality of Castilla',
    province: {
      code: '056200000',
      name: 'Sorsogon'
    },
    region: {
      code: '050000000',
      name: 'Bicol Region',
      short: 'Region V'
    }
  },
  colours: {
    primary: '#c81e2c',
    deep: '#5c0b12',
    accent: '#ffe096'
  },
  seal: null,
  photo: null,
  contact: {
    address: '',
    phone: '',
    email: '',
    website: 'https://www.castillasorsogon.gov.ph',
    zipCode: '4713',
    landlineExample: '(056) 123 4567'
  },
  offices: {
    obo: {
      name: 'Office of the Building Official (Municipal Engineering Office)',
      shortName: 'OBO',
      email: 'obo@castilla.gov.ph',
      phone: '(056) 000-0002',
      hours: 'Monday–Friday, 8:00 AM–5:00 PM',
      address: ''
    },
    zoning: {
      name: 'Municipal Planning and Development Office (Zoning Administrator)',
      shortName: 'MPDO',
      email: 'mpdo@castilla.gov.ph',
      phone: '(056) 000-0003',
      hours: 'Monday–Friday, 8:00 AM–5:00 PM',
      address: ''
    },
    fire: {
      name: 'Bureau of Fire Protection – Castilla Fire Station',
      shortName: 'BFP Castilla',
      email: 'bfp.castilla@bfp.gov.ph',
      phone: '(056) 000-0004',
      hours: 'Monday–Friday, 8:00 AM–5:00 PM (inspections by schedule)',
      address: ''
    },
    health: {
      name: 'Municipal Health Office (Sanitary Permit Unit)',
      shortName: 'MHO',
      email: 'mho@castilla.gov.ph',
      phone: '(056) 000-0005',
      hours: 'Monday–Friday, 8:00 AM–5:00 PM',
      address: ''
    },
    treasury: {
      name: "Municipal Treasurer's Office",
      shortName: 'MTO',
      email: 'treasury@castilla.gov.ph',
      phone: '(056) 000-0006',
      hours: 'Monday–Friday, 8:00 AM–5:00 PM',
      address: ''
    },
    mayor: {
      name: 'Office of the Municipal Mayor (Releasing Unit)',
      shortName: 'Mayor’s Office',
      email: 'mayors.office@castilla.gov.ph',
      phone: '(056) 000-0007',
      hours: 'Monday–Friday, 8:00 AM–5:00 PM',
      address: ''
    }
  },
  signatories: {
    obo: {
      name: '',
      title: 'Building Official'
    },
    zoning: {
      name: '',
      title: 'Zoning Administrator'
    },
    fire: {
      name: '',
      title: 'Fire Marshal'
    },
    health: {
      name: '',
      title: 'Municipal Health Officer'
    },
    treasury: {
      name: '',
      title: 'Municipal Treasurer'
    },
    mayor: {
      name: '',
      title: 'Municipal Mayor'
    }
  },
  numberFormats: {
    permit: '{PREFIX}-{YYYY}-{SEQ:6}',
    application: 'E-BPCO-{YYYY}-{SEQ:6}',
    orderOfPayment: 'OP-{YYYY}-{SEQ:6}'
  },
  forms: {
    'Building Permit': {
      url: '/lgu/forms/Building%20Permit?v=1'
    },
    'Architectural Permit': {
      url: '/lgu/forms/Architectural%20Permit?v=1'
    },
    'Civil / Structural Permit': {
      url: '/lgu/forms/Civil%20%2F%20Structural%20Permit?v=1'
    },
    'Demolition Permit': {
      url: '/lgu/forms/Demolition%20Permit?v=1'
    },
    'Zoning / Locational Clearance': {
      url: '/lgu/forms/Zoning%20%2F%20Locational%20Clearance?v=1'
    },
    'Electrical Permit': {
      url: '/lgu/forms/Electrical%20Permit?v=1'
    },
    'Electronics Permit': {
      url: '/lgu/forms/Electronics%20Permit?v=1'
    },
    'Mechanical Permit': {
      url: '/lgu/forms/Mechanical%20Permit?v=1'
    },
    'Plumbing Permit': {
      url: '/lgu/forms/Plumbing%20Permit?v=1'
    },
    'Sanitary Permit': {
      url: '/lgu/forms/Sanitary%20Permit?v=1'
    },
    'Interior Design Permit': {
      url: '/lgu/forms/Interior%20Design%20Permit?v=1'
    },
    'Fencing Permit': {
      url: '/lgu/forms/Fencing%20Permit?v=1'
    },
    'Sign Permit': {
      url: '/lgu/forms/Sign%20Permit?v=1'
    },
    'Excavation Permit': {
      url: '/lgu/forms/Excavation%20Permit?v=1'
    },
    'FSEC for Building Permit (BFP)': {
      url: '/lgu/forms/FSEC%20for%20Building%20Permit%20(BFP)?v=1'
    },
    'Certificate of Occupancy': {
      url: '/lgu/forms/Certificate%20of%20Occupancy?v=1'
    },
    'FSIC for Occupancy Permit (BFP)': {
      url: '/lgu/forms/FSIC%20for%20Occupancy%20Permit%20(BFP)?v=1'
    },
    checklist: {
      url: '/lgu/forms/checklist?v=1'
    }
  }
};

/** A city in another province, for specs that must not pass by matching Castilla. */
export const NAGA_TEST_SETTINGS: LguSettingsResponse = {
  ...CASTILLA_TEST_SETTINGS,
  shortCode: 'NAG',
  lgu: {
    psgcCode: '051724000',
    name: 'City of Naga',
    kind: 'city',
    officialName: 'City of Naga',
    province: { code: '051700000', name: 'Camarines Sur' },
    region: { code: '050000000', name: 'Bicol Region', short: 'Region V' },
  },
  contact: { ...CASTILLA_TEST_SETTINGS.contact, website: 'https://www.naga.gov.ph', zipCode: '4400', landlineExample: '(054) 473 1234' },
  offices: {
    ...CASTILLA_TEST_SETTINGS.offices,
    fire: { ...CASTILLA_TEST_SETTINGS.offices.fire, name: 'Bureau of Fire Protection – Naga City Fire Station', shortName: 'BFP Naga' },
  },
  forms: {},
};
export const NAGA_TEST_BARANGAYS: readonly string[] = ['Abella', 'Bagumbayan Norte', 'Concepcion Pequeña', 'Dinaga', 'Peñafrancia', 'Triangulo'];

/** A Metro Manila city: its "province" is a district, printed nowhere. */
export const MANILA_TEST_SETTINGS: LguSettingsResponse = {
  ...CASTILLA_TEST_SETTINGS,
  shortCode: 'MNL',
  lgu: {
    psgcCode: '133900000',
    name: 'City of Manila',
    kind: 'city',
    officialName: 'City of Manila',
    province: { code: '133900000', name: 'First District' },
    region: { code: '130000000', name: 'National Capital Region', short: 'NCR' },
  },
  forms: {},
};
export const MANILA_TEST_BARANGAYS: readonly string[] = ['Barangay 1', 'Barangay 2', 'Barangay 659-A'];

export function installLgu(settings: LguSettingsResponse, barangays: readonly string[] = []): void {
  writeLguState(settings, barangays);
}

export function installCastilla(): void {
  installLgu(CASTILLA_TEST_SETTINGS, CASTILLA_TEST_BARANGAYS);
}

/** Back to the neutral, unconfigured defaults. */
export function resetLgu(): void {
  writeLguState(DEFAULT_LGU_SETTINGS, []);
}
