import { useCallback, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { buildGeocodingBias } from '../lib/locationDefaults';

export interface GeocodeResult {
  lat: number;
  lng: number;
  formattedAddress?: string;
}

export interface UseAddressGeocodeReturn {
  isConfigured: boolean;
  ready: boolean;
  loading: boolean;
  error: string | null;
  geocodeAddress: (addressQuery: string, cityOverride?: string | null) => Promise<GeocodeResult | null>;
}

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';

function isQuotaOrAuthError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? String((err as { status?: unknown }).status ?? '')
      : '';
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  const combined = `${msg} ${status} ${code}`.toUpperCase();
  return (
    combined.includes('429') ||
    combined.includes('RESOURCE_EXHAUSTED') ||
    combined.includes('OVER_QUERY_LIMIT') ||
    combined.includes('OVERQUOTA') ||
    combined.includes('QUOTAEXCEEDED')
  );
}

/**
 * Geocodes a street address or landmark using Google Maps Places API (New)
 * `Place.searchByText` via `@vis.gl/react-google-maps`.
 * Avoids the deprecated `google.maps.Geocoder` JS class and browser CORS traps.
 */
export function useAddressGeocode(): UseAddressGeocodeReturn {
  const placesLib = useMapsLibrary('places');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isConfigured = Boolean(MAPS_API_KEY);
  const ready = Boolean(isConfigured && placesLib?.Place);

  const geocodeAddress = useCallback(
    async (addressQuery: string, cityOverride?: string | null): Promise<GeocodeResult | null> => {
      const cleaned = addressQuery.trim();
      if (!cleaned) {
        setError('Enter an address or landmark before fetching coordinates.');
        return null;
      }

      if (!isConfigured) {
        setError('Google Maps API key is not configured. Pick coordinates directly on the map pin.');
        return null;
      }

      if (!placesLib?.Place) {
        setError('Maps search library is still loading. Try again in a moment or pick on the map.');
        return null;
      }

      setLoading(true);
      setError(null);
      try {
        const bias = buildGeocodingBias(cityOverride);
        const queryWithCity = /india|delhi|gurugram|gurgaon|noida|faridabad|ncr/i.test(cleaned)
          ? cleaned
          : `${cleaned}, ${bias.cityLabel}, India`;
        const response = await placesLib.Place.searchByText({
          textQuery: queryWithCity,
          fields: ['location', 'formattedAddress'],
          maxResultCount: 1,
          language: bias.language,
          region: bias.region,
          locationBias: {
            center: bias.center,
            radius: bias.radiusMeters,
          },
          internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
        });

        const firstPlace = response?.places?.[0];
        const loc = firstPlace?.location;
        if (!loc) {
          setError('No matching location found. Adjust the address or place the pin manually on the map.');
          return null;
        }

        const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
        const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
        if (Number.isNaN(lat) || Number.isNaN(lng)) {
          setError('Location coordinates were unavailable for that address.');
          return null;
        }

        return {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          formattedAddress: firstPlace.formattedAddress ?? undefined,
        };
      } catch (err) {
        if (isQuotaOrAuthError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          setError('Google Maps quota reached. Please pick coordinates manually on the pin fallback.');
        } else {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not geocode address. Drop a pin manually on the map.'
          );
        }
        return null;
      } finally {
        setLoading(false);
      }
    },
    [isConfigured, placesLib]
  );

  return {
    isConfigured,
    ready,
    loading,
    error,
    geocodeAddress,
  };
}
