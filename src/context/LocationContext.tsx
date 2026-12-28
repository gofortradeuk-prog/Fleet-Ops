import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_CITY_FALLBACK,
  getDefaultLocation,
  LOCATION_DEFAULTS,
  normalizeCityCode,
  setCachedDefaultCity,
  type CityLocationDefaults,
  type DefaultCityCode,
} from '../lib/locationDefaults';
import {
  saveLocationSettings,
  subscribeLocationSettings,
} from '../services/locationSettings.service';
import { useAuth } from './AuthContext';

interface LocationContextValue {
  defaultCity: DefaultCityCode;
  location: CityLocationDefaults;
  loading: boolean;
  setDefaultCity: (actorUid: string, city: DefaultCityCode) => Promise<void>;
  getCityLocation: (cityOverride?: string | null) => CityLocationDefaults;
}

const LocationContext = createContext<LocationContextValue>({
  defaultCity: DEFAULT_CITY_FALLBACK,
  location: LOCATION_DEFAULTS[DEFAULT_CITY_FALLBACK],
  loading: false,
  setDefaultCity: async () => undefined,
  getCityLocation: (cityOverride) => getDefaultLocation(cityOverride),
});

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authReady, firebaseUser, userProfile } = useAuth();
  const [defaultCity, setDefaultCityState] = useState<DefaultCityCode>(DEFAULT_CITY_FALLBACK);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!authReady || !firebaseUser || !userProfile) {
      setCachedDefaultCity(DEFAULT_CITY_FALLBACK);
      setDefaultCityState(DEFAULT_CITY_FALLBACK);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsub = subscribeLocationSettings(
      (cfg) => {
        setDefaultCityState(cfg.defaultCity);
        setLoading(false);
      },
      () => {
        setDefaultCityState(DEFAULT_CITY_FALLBACK);
        setLoading(false);
      }
    );

    return () => {
      unsub();
    };
  }, [authReady, firebaseUser, userProfile]);

  const setDefaultCity = useCallback(async (actorUid: string, city: DefaultCityCode) => {
    const saved = await saveLocationSettings(actorUid, city);
    setDefaultCityState(saved.defaultCity);
  }, []);

  const getCityLocation = useCallback(
    (cityOverride?: string | null): CityLocationDefaults => {
      const override = normalizeCityCode(cityOverride);
      return LOCATION_DEFAULTS[override ?? defaultCity];
    },
    [defaultCity]
  );

  const value = useMemo<LocationContextValue>(
    () => ({
      defaultCity,
      location: LOCATION_DEFAULTS[defaultCity],
      loading,
      setDefaultCity,
      getCityLocation,
    }),
    [defaultCity, loading, setDefaultCity, getCityLocation]
  );

  return <LocationContext.Provider value={value}>{children}</LocationContext.Provider>;
};

export function useDefaultLocation(): LocationContextValue {
  return useContext(LocationContext);
}
