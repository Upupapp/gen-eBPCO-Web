// The local (seed/demo) business shape, after BusinessModel in
// ebpco-mobile/lib/core/models/business_model.dart.
//
// The category is the server's own text: one of the eight in
// business-categories.ts (REAL_CATEGORY_OPTIONS) for every business the API
// holds. The six-value list copied from the mobile app's old mock model, with
// "Wholesale" (which the API refuses) and without Construction, Transport and
// Agriculture, is gone (ED-18, 6 Dec 2026): one category list in this portal.
export type BusinessCategory = string;
export type BusinessStatus = 'Active' | 'Inactive';

// Mobile's BusinessRepository.fetchAll() returns a List<BusinessModel> per
// applicant — one applicant can own several businesses — so `ownerApplicantId`
// is a many-to-one link, never assumed to be one business per user.
export interface Business {
  id: string;
  name: string;
  category: BusinessCategory;
  ownerApplicantId: string;
  street: string;
  barangay: string;
  city: string;
  province: string;
  registrationNumber: string;
  dateRegisteredValue: Date;
  dateRegistered: string;
  status: BusinessStatus;
}
