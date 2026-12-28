import React, { useEffect, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  type MapMouseEvent,
  Pin,
} from '@vis.gl/react-google-maps';
import { Crosshair, Loader2, MapPin, Navigation } from 'lucide-react';
import { useDefaultLocation } from '../../context/LocationContext';
import { useAddressGeocode } from '../../hooks/useAddressGeocode';

interface EmployeeMapPinPickerProps {
  lat: number | null;
  lng: number | null;
  addressText: string;
  pincodeText?: string;
  siteLat?: number;
  siteLng?: number;
  siteName?: string;
  onChange: (lat: number | null, lng: number | null) => void;
}

export const EmployeeMapPinPicker: React.FC<EmployeeMapPinPickerProps> = ({
  lat,
  lng,
  addressText,
  pincodeText,
  siteLat,
  siteLng,
  siteName,
  onChange,
}) => {
  const { location: defaultLocation } = useDefaultLocation();
  const { isConfigured, ready, loading, error, geocodeAddress } = useAddressGeocode();
  const [quotaReached, setQuotaReached] = useState(false);
  const [lookupStatus, setLookupStatus] = useState<string | null>(null);

  useEffect(() => {
    const onQuota = () => setQuotaReached(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const hasValidCoords =
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    !Number.isNaN(lat) &&
    !Number.isNaN(lng) &&
    lat !== 0 &&
    lng !== 0;

  const fallbackCenter =
    typeof siteLat === 'number' &&
    typeof siteLng === 'number' &&
    !Number.isNaN(siteLat) &&
    !Number.isNaN(siteLng) &&
    siteLat !== 0 &&
    siteLng !== 0
      ? { lat: siteLat, lng: siteLng }
      : defaultLocation.center;

  const mapCenter = hasValidCoords ? { lat: lat!, lng: lng! } : fallbackCenter;

  const handleFetchCoordinates = async () => {
    setLookupStatus(null);
    const fullQuery = [addressText.trim(), pincodeText?.trim(), defaultLocation.label, 'India']
      .filter(Boolean)
      .join(', ');
    if (!fullQuery || fullQuery === `${defaultLocation.label}, India`) {
      setLookupStatus('Enter a home address or landmark first.');
      return;
    }
    const result = await geocodeAddress(fullQuery, defaultLocation.code);
    if (result) {
      onChange(result.lat, result.lng);
      setLookupStatus(
        result.formattedAddress
          ? `Pinned: ${result.formattedAddress}`
          : `Coordinates updated (${result.lat}, ${result.lng})`
      );
    }
  };

  const handleMapClick = (event: MapMouseEvent) => {
    const clicked = event.detail.latLng;
    if (!clicked) return;
    onChange(Number(clicked.lat.toFixed(6)), Number(clicked.lng.toFixed(6)));
    setLookupStatus('Pin updated from map click.');
  };

  const handleMarkerDragEnd = (event: google.maps.MapMouseEvent) => {
    const pos = event.latLng;
    if (!pos) return;
    onChange(Number(pos.lat().toFixed(6)), Number(pos.lng().toFixed(6)));
    setLookupStatus('Pin position updated.');
  };

  // Interactive offline / quota-fallback coordinate pin pad centered around the client site
  const handleFallbackPadClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width - 0.5;
    const relY = 0.5 - (e.clientY - rect.top) / rect.height;
    const spanDeg = 0.18; // ~20 km radius around site center
    const nextLat = Number((fallbackCenter.lat + relY * spanDeg).toFixed(6));
    const nextLng = Number((fallbackCenter.lng + relX * spanDeg).toFixed(6));
    onChange(nextLat, nextLng);
    setLookupStatus('Pin placed using coordinate grid.');
  };

  const showGoogleMap = isConfigured && !quotaReached;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-slate-600" />
          <span className="text-xs font-semibold text-slate-800">
            Pickup Location Pin & Geocoding
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showGoogleMap && (
            <button
              type="button"
              disabled={loading || !ready}
              onClick={handleFetchCoordinates}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Navigation className="h-3.5 w-3.5 text-teal-600" />
              )}
              {loading ? 'Geocoding…' : 'Fetch from Address'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onChange(
                Number(fallbackCenter.lat.toFixed(6)),
                Number(fallbackCenter.lng.toFixed(6))
              );
              setLookupStatus(
                siteName ? `Centered on ${siteName}. Drag pin to home location.` : 'Centered pin.'
              );
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Drop at Site
          </button>
        </div>
      </div>

      {/* Explicit lat/lng numeric inputs always editable */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Latitude
          </label>
          <input
            type="number"
            step="0.000001"
            value={lat ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              onChange(raw === '' ? null : Number(raw), lng);
            }}
            placeholder={`e.g. ${defaultLocation.center.lat.toFixed(6)}`}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Longitude
          </label>
          <input
            type="number"
            step="0.000001"
            value={lng ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              onChange(lat, raw === '' ? null : Number(raw));
            }}
            placeholder={`e.g. ${defaultLocation.center.lng.toFixed(6)}`}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {showGoogleMap ? (
        <div className="h-64 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={mapCenter}
            center={mapCenter}
            defaultZoom={hasValidCoords ? 15 : 12}
            gestureHandling="greedy"
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            onClick={handleMapClick}
            className="h-full w-full"
          >
            {hasValidCoords && (
              <AdvancedMarker
                position={{ lat: lat!, lng: lng! }}
                draggable
                onDragEnd={handleMarkerDragEnd}
                title="Employee Pickup Pin (drag to adjust)"
              >
                <Pin
                  background="#0f172a"
                  borderColor="#334155"
                  glyphColor="#ffffff"
                />
              </AdvancedMarker>
            )}
            {typeof siteLat === 'number' &&
              typeof siteLng === 'number' &&
              siteLat !== 0 &&
              siteLng !== 0 && (
                <AdvancedMarker
                  position={{ lat: siteLat, lng: siteLng }}
                  title={siteName || 'Office Site'}
                >
                  <Pin
                    background="#059669"
                    borderColor="#047857"
                    glyphColor="#ffffff"
                    scale={0.85}
                  />
                </AdvancedMarker>
              )}
          </GoogleMap>
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={handleFallbackPadClick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              onChange(fallbackCenter.lat, fallbackCenter.lng);
            }
          }}
          className="relative h-48 w-full cursor-crosshair overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white"
        >
          <div
            className="absolute inset-0 opacity-40"
            style={{
              backgroundImage:
                'linear-gradient(to right, #cbd5e1 1px, transparent 1px), linear-gradient(to bottom, #cbd5e1 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          />
          <div className="relative z-10 flex h-full flex-col items-center justify-center p-4 text-center">
            <MapPin className="h-6 w-6 text-slate-700" />
            <p className="mt-1.5 text-xs font-medium text-slate-700">
              Click anywhere on this pin pad to set relative coordinates around{' '}
              {siteName || 'city center'}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {hasValidCoords
                ? `Selected: ${lat?.toFixed(6)}, ${lng?.toFixed(6)}`
                : 'Or enter Latitude & Longitude above'}
            </p>
          </div>
        </div>
      )}

      {(error || lookupStatus) && (
        <p className={`text-[11px] ${error ? 'text-amber-700' : 'text-slate-600'}`}>
          {error || lookupStatus}
        </p>
      )}
      <p className="text-[11px] text-slate-500">
        Tip: Click anywhere on the map or drag the dark pin to refine the exact pickup landmark.
        Green pin indicates the office site.
      </p>
    </div>
  );
};
