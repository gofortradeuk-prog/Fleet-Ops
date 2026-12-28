import React, { useEffect, useState } from 'react';
import { MapPin, Save } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDefaultLocation } from '../../context/LocationContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  DEFAULT_CITY_OPTIONS,
  LOCATION_DEFAULTS,
  type DefaultCityCode,
} from '../../lib/locationDefaults';

interface DefaultLocationSettingsCardProps {
  canEdit: boolean;
}

export const DefaultLocationSettingsCard: React.FC<DefaultLocationSettingsCardProps> = ({
  canEdit,
}) => {
  const { userProfile } = useAuth();
  const { defaultCity, setDefaultCity } = useDefaultLocation();
  const { showToast } = useToast();

  const [selectedCity, setSelectedCity] = useState<DefaultCityCode>(defaultCity);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelectedCity(defaultCity);
  }, [defaultCity]);

  const preview = LOCATION_DEFAULTS[selectedCity];
  const isDirty = selectedCity !== defaultCity;

  const handleSave = async () => {
    if (!userProfile?.uid || !canEdit) return;
    setSaving(true);
    try {
      await setDefaultCity(userProfile.uid, selectedCity);
      showToast({
        variant: 'success',
        title: `Default location set to ${preview.label}`,
        description: `Maps, templates, demo seeds, and blank defaults now use ${preview.label} (${preview.state}, GST code ${preview.gstStateCode}).`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save default location',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-teal-600" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Default Location (Delhi NCR)</h2>
            <p className="text-xs text-slate-500">
              Controls default map centers, geocoding bias, Excel templates, placeholders, and demo seeds. Existing Firestore records are not changed.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            disabled={saving || !isDirty}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save Location'}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label
            htmlFor="default-city-select"
            className="block text-xs font-medium text-slate-700 mb-1"
          >
            Default City
          </label>
          <select
            id="default-city-select"
            value={selectedCity}
            disabled={!canEdit || saving}
            onChange={(e) => setSelectedCity(e.target.value as DefaultCityCode)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none disabled:bg-slate-100"
          >
            {DEFAULT_CITY_OPTIONS.map((code) => {
              const item = LOCATION_DEFAULTS[code];
              return (
                <option key={code} value={code}>
                  {item.label} — {item.state} (GST {item.gstStateCode})
                </option>
              );
            })}
          </select>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Individual clients can override this city in Masters → Clients. Timezone remains{' '}
            <span className="font-mono">Asia/Kolkata</span> and country code{' '}
            <span className="font-mono">+91</span>.
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-slate-500">State / GST Code</span>
            <span className="font-medium text-slate-900 font-mono">
              {preview.state} ({preview.gstStateCode})
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Map Centre</span>
            <span className="font-medium text-slate-900 font-mono">
              {preview.center.lat.toFixed(4)}, {preview.center.lng.toFixed(4)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Pincode Prefix</span>
            <span className="font-medium text-slate-900 font-mono">
              {preview.pincodePrefixes.join(', ')}xxx (Zoom {preview.defaultZoom})
            </span>
          </div>
          <div className="flex items-start justify-between gap-2 pt-1 border-t border-slate-200">
            <span className="text-slate-500 shrink-0">Sample Areas</span>
            <span className="text-right text-slate-700">
              {preview.sampleLocalities.slice(0, 4).join(', ')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
