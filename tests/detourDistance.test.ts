import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DETOUR_BILLING_ORIGIN,
  calculateDetourDistanceKm,
  calculateRouteBillingDistance,
  makeDetourDistanceKey,
  resolveOfficialTripBillingKm,
} from '../src/lib/detourDistance';

describe('Air India Training Academy DETOUR billing distance', () => {
  it('uses verified Air India Training Academy Sector 75 Gurugram coordinates', () => {
    assert.equal(DETOUR_BILLING_ORIGIN.name, 'Air India Training Academy');
    assert.equal(DETOUR_BILLING_ORIGIN.pincode, '122101');
    assert.equal(DETOUR_BILLING_ORIGIN.lat, 28.39865);
    assert.equal(DETOUR_BILLING_ORIGIN.lng, 77.00927);
    assert.equal(DETOUR_BILLING_ORIGIN.roadFactor, 1.28);
  });

  it('applies identical Haversine × 1.28 distance methodology for PICKUP and DROP', () => {
    // Dwarka Sector 21 approx coordinates
    const stop = { lat: 28.5522, lng: 77.0587 };
    const dropRes = calculateDetourDistanceKm(stop, 'DROP');
    const pickupRes = calculateDetourDistanceKm(stop, 'PICKUP');

    assert.equal(dropRes.method, 'HAVERSINE_ROAD');
    assert.equal(pickupRes.method, 'HAVERSINE_ROAD');
    assert.ok(dropRes.km !== null && dropRes.km > 15 && dropRes.km < 35);
    assert.equal(dropRes.km, pickupRes.km);
    assert.equal(dropRes.min, pickupRes.min);
  });

  it('prefers Google Route Matrix entry identically for both directions when present', () => {
    const stop = { lat: 28.4595, lng: 77.0266 };
    const dropKey = makeDetourDistanceKey(
      DETOUR_BILLING_ORIGIN.lat,
      DETOUR_BILLING_ORIGIN.lng,
      stop.lat,
      stop.lng
    );
    const pickupKey = makeDetourDistanceKey(
      stop.lat,
      stop.lng,
      DETOUR_BILLING_ORIGIN.lat,
      DETOUR_BILLING_ORIGIN.lng
    );

    const matrix = {
      [dropKey]: { km: 11.42, min: 26 },
      [pickupKey]: { km: 11.42, min: 26 },
    };

    const dropRes = calculateDetourDistanceKm(stop, 'DROP', { matrix });
    const pickupRes = calculateDetourDistanceKm(stop, 'PICKUP', { matrix });

    assert.equal(dropRes.method, 'GOOGLE_MATRIX');
    assert.equal(pickupRes.method, 'GOOGLE_MATRIX');
    assert.equal(dropRes.km, 11.42);
    assert.equal(pickupRes.km, 11.42);
    assert.equal(dropRes.min, 26);
    assert.equal(pickupRes.min, 26);
  });

  it('returns null (MISSING_COORDS) when stop coordinates are absent', () => {
    const missing = calculateDetourDistanceKm({ lat: null, lng: null }, 'DROP');
    assert.equal(missing.km, null);
    assert.equal(missing.min, null);
    assert.equal(missing.method, 'MISSING_COORDS');
  });

  it('excludes cancelled stops and picks the farthest active stop as billingKm', () => {
    const nearStop = {
      employeeDocId: 'emp-near',
      lat: 28.41,
      lng: 77.02,
      boardingStatus: 'Boarded' as const,
    };
    const farActiveStop = {
      employeeDocId: 'emp-far-active',
      lat: 28.55,
      lng: 77.06,
      boardingStatus: 'Dropped' as const,
    };
    const cancelledFurthestStop = {
      employeeDocId: 'emp-cancelled',
      lat: 28.70,
      lng: 77.20,
      boardingStatus: 'Cancelled' as const,
    };

    const summary = calculateRouteBillingDistance(
      [nearStop, farActiveStop, cancelledFurthestStop],
      'DROP'
    );
    const expectedFar = calculateDetourDistanceKm(farActiveStop, 'DROP').km;
    const expectedNear = calculateDetourDistanceKm(nearStop, 'DROP').km;

    assert.equal(summary.stopDistances.length, 2);
    assert.equal(summary.billingKm, expectedFar);
    assert.equal(
      summary.totalStopKmSum,
      Math.round(((expectedNear ?? 0) + (expectedFar ?? 0)) * 100) / 100
    );
  });

  it('uses DETOUR origin as official trip billing KM and falls back only when no stop has GPS', () => {
    const stop = { employeeDocId: 'e1', lat: 28.4595, lng: 77.0266 };
    const expectedKm = calculateDetourDistanceKm(stop, 'PICKUP').km;

    const withGps = resolveOfficialTripBillingKm({
      direction: 'PICKUP',
      stops: [stop],
      totalKm: 99,
      actualKm: 88,
      closure: { actualKm: 77 },
    });
    assert.equal(withGps.source, 'DETOUR_ORIGIN');
    assert.equal(withGps.km, expectedKm);

    const withoutGps = resolveOfficialTripBillingKm({
      direction: 'DROP',
      stops: [{ employeeDocId: 'e2', lat: null, lng: null }],
      totalKm: 18.5,
      actualKm: 20.2,
    });
    assert.equal(withoutGps.source, 'FALLBACK_TRIP_KM');
    assert.equal(withoutGps.km, 20.2);
  });
});
