import React, { useState, useEffect, useRef } from 'react';

// EnhancedLocationSearch
// - Single input, borderless inner field, pill outer container
// - Debounced in-house city search, Google Places fallback
// - Enter selects first suggestion; Escape closes menu
export default function EnhancedLocationSearch({ selectedLocation, onLocationSelect, compact = false }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [displayLocation, setDisplayLocation] = useState(selectedLocation);
  const inputRef = useRef(null);
  const searchTimeoutRef = useRef(null);

  // Default location (Toronto fallback)
  const currentLocation = displayLocation || selectedLocation || {
    city: 'Toronto',
    region: 'Ontario',
    country: 'Canada',
    stateCode: 'ON',
    countryCode: 'CA',
    lat: 43.653226,
    lon: -79.383184,
  };

  const countryCodeToName = {
    CA: 'Canada',
    US: 'United States',
    GB: 'United Kingdom',
    UK: 'United Kingdom',
    DE: 'Germany',
    FR: 'France',
    IT: 'Italy',
    ES: 'Spain',
    NL: 'Netherlands',
    BE: 'Belgium',
    CH: 'Switzerland',
    AT: 'Austria',
    SE: 'Sweden',
    NO: 'Norway',
    DK: 'Denmark',
    FI: 'Finland',
    IE: 'Ireland',
    PT: 'Portugal',
    AU: 'Australia',
    NZ: 'New Zealand',
    JP: 'Japan',
    KR: 'South Korea',
    SG: 'Singapore',
    HK: 'Hong Kong',
    MX: 'Mexico',
    BR: 'Brazil',
    AR: 'Argentina',
    CL: 'Chile',
    CO: 'Colombia',
    PE: 'Peru',
  };

  // Compact mode: keep focus behavior neutral
  useEffect(() => {
    if (inputRef.current && compact) {
      setTimeout(() => inputRef.current?.blur?.(), 0);
    }
  }, [compact]);

  // Reflect selectedLocation into display when not editing
  useEffect(() => {
    if (!isEditing) setDisplayLocation(selectedLocation);
  }, [selectedLocation, isEditing]);

  // Debounced search
  useEffect(() => {
    if (searchQuery.length >= 2) {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = setTimeout(() => {
        searchCities(searchQuery);
      }, 300);
    } else {
      setSuggestions([]);
      setError(null);
    }
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [searchQuery]);

  const searchCities = async (query) => {
    setIsLoading(true);
    setError(null);
    setSuggestions([]);

    try {
      // 1) In-house city search first
      const inHouseResponse = await fetch(`/api/location/search?query=${encodeURIComponent(query)}`);
      if (inHouseResponse.ok) {
        const inHouseData = await inHouseResponse.json();
        if (inHouseData.success && Array.isArray(inHouseData.suggestions) && inHouseData.suggestions.length > 0) {
          const inHouseResults = inHouseData.suggestions.map((city) => ({
            place_id: `inhouse_${city.name.toLowerCase().replace(/\s+/g, '_')}`,
            formatted_address: `${city.name}, ${city.region}, ${city.country}`,
            geometry: { location: { lat: city.lat, lng: city.lon } },
            address_components: [
              { long_name: city.name, types: ['locality'] },
              { long_name: city.region, short_name: city.region, types: ['administrative_area_level_1'] },
              { long_name: city.country, short_name: city.countryCode, types: ['country'] },
            ],
            name: city.name,
            source: 'inhouse',
          }));
          setSuggestions(inHouseResults);
          setIsLoading(false);
          return;
        }
      }

      // 2) Google Places fallback (if available)
      if (typeof window !== 'undefined' && window.google?.maps?.places) {
        const service = new window.google.maps.places.AutocompleteService();
        const request = { input: query, types: ['(cities)'], componentRestrictions: {} };
        service.getPlacePredictions(request, (predictions, status) => {
          if (status === window.google.maps.places.PlacesServiceStatus.OK && predictions) {
            const googleResults = predictions.slice(0, 5).map((prediction) => ({
              place_id: prediction.place_id,
              formatted_address: prediction.description,
              geometry: null,
              address_components: null,
              name: prediction.structured_formatting?.main_text || prediction.description,
              source: 'google',
            }));
            setSuggestions(googleResults);
            setIsLoading(false);
          } else {
            setSuggestions([]);
            setError('No cities found. Try typing a major city name.');
            setIsLoading(false);
          }
        });
      } else {
        setSuggestions([]);
        setError('Search temporarily unavailable. Try typing a major city name.');
        setIsLoading(false);
      }
    } catch (e) {
      console.error('🔍 [EnhancedLocationSearch] Search Error:', e?.message || e);
      setError(`Search error: ${e?.message || 'Unknown error'}`);
      setSuggestions([]);
      setIsLoading(false);
    }
  };

  const extractLocationData = (place) => {
    let lat;
    let lng;
    try {
      const loc = place?.geometry?.location;
      if (loc) {
        const rawLat = typeof loc.lat === 'function' ? loc.lat() : loc.lat;
        const rawLng = typeof loc.lng === 'function' ? loc.lng() : loc.lng;
        lat = Number(rawLat);
        lng = Number(rawLng);
      }
    } catch {}
    if (!Number.isFinite(lat)) lat = Number(place?.lat);
    if (!Number.isFinite(lng)) lng = Number(place?.lng || place?.lon);

    const location = {
      placeId: place.place_id,
      name: place.name,
      formattedAddress: place.formatted_address,
      lat,
      lon: lng,
      latitude: lat,
      longitude: lng,
    };

    if (place.address_components) {
      place.address_components.forEach((component) => {
        const types = component.types || [];
        if (types.includes('locality')) location.city = component.long_name;
        else if (types.includes('administrative_area_level_1')) location.stateCode = component.short_name;
        else if (types.includes('country')) {
          location.country = component.long_name;
          location.countryCode = component.short_name;
        }
      });
    }
    if (!location.city && place.name) location.city = place.name;
    return location;
  };

  const handleLocationSelect = async (locationData) => {
    setDisplayLocation(locationData);
    setIsEditing(false);
    setSearchQuery('');
    setSuggestions([]);
    setError(null);

    if (onLocationSelect) onLocationSelect(locationData);

    if (locationData.city) {
      try {
        let countryName = locationData.country;
        if (locationData.countryCode && countryCodeToName[locationData.countryCode]) {
          countryName = countryCodeToName[locationData.countryCode];
        }
        await fetch('/api/events/request-city', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            city: locationData.city,
            country: countryName,
            latitude: locationData.lat,
            longitude: locationData.lon,
          }),
        });
      } catch {}
    }
  };

  const handleSuggestionClick = async (suggestion) => {
    if (suggestion.source === 'google' && !suggestion.geometry) {
      setIsLoading(true);
      try {
        if (typeof window !== 'undefined' && window.google?.maps?.places) {
          const service = new window.google.maps.places.PlacesService(document.createElement('div'));
          const request = {
            placeId: suggestion.place_id,
            fields: ['place_id', 'formatted_address', 'geometry', 'address_components', 'name'],
          };
          service.getDetails(request, (place, status) => {
            setIsLoading(false);
            if (status === window.google.maps.places.PlacesServiceStatus.OK && place) {
              handleLocationSelect(extractLocationData(place));
            } else {
              setError('Unable to get location details. Please try another city.');
            }
          });
          return;
        }
        setIsLoading(false);
        setError('Google Maps not available. Please try again.');
        return;
      } catch (e) {
        setIsLoading(false);
        setError('Unable to get location details. Please try another city.');
        return;
      }
    }
    handleLocationSelect(extractLocationData(suggestion));
  };

  const handleInputChange = (e) => {
    const value = e.target.value;
    setSearchQuery(value);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      setIsEditing(false);
      setSuggestions([]);
      try {
        e.currentTarget?.blur?.();
      } catch {}
    } else if (e.key === 'Enter') {
      if (suggestions && suggestions.length > 0) handleSuggestionClick(suggestions[0]);
    }
  };

  const formatLocationDisplay = (location) => {
    if (!location) return 'Unknown Location';
    if (location.formattedAddress) return location.formattedAddress;
    const parts = [];
    if (location.city) parts.push(location.city);
    if (location.stateCode || location.region) parts.push(location.stateCode || location.region);
    if (location.country) parts.push(location.country);
    return parts.join(', ') || 'Unknown Location';
  };

  const containerStyle = compact
    ? {
        padding: '0 12px',
        marginBottom: 0,
        height: 40,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: 'var(--surface-bg)',
        WebkitBackdropFilter: 'blur(10px)',
        backdropFilter: 'blur(10px)',
        borderRadius: 999,
        border: '1px solid var(--surface-border)',
        boxShadow: '0 6px 18px rgba(0, 0, 0, 0.08)',
        color: 'var(--text-dark)',
        position: 'relative',
        width: '100%',
      }
    : {
        padding: '0.75rem 1rem',
        marginBottom: '1.25rem',
        background: 'var(--surface-bg)',
        WebkitBackdropFilter: 'blur(10px)',
        backdropFilter: 'blur(10px)',
        borderRadius: '12px',
        border: '1px solid var(--surface-border)',
        boxShadow: '0 6px 18px rgba(0, 0, 0, 0.08)',
        color: 'var(--text-dark)',
        position: 'relative',
        width: '100%',
      };

  return (
    <div style={containerStyle}>
      <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
  <span style={{ color: 'var(--dm-cta)' }}>📍</span>
        <div style={{ flex: 1, position: 'relative' }}>
          <input
            ref={inputRef}
            type="text"
            value={isEditing ? searchQuery : formatLocationDisplay(currentLocation)}
            onChange={(e) => {
              setIsEditing(true);
              handleInputChange(e);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search for a city..."
            style={{
              width: '100%',
              padding: compact ? '8px 10px' : '0.25rem 0',
              height: compact ? 40 : undefined,
              lineHeight: compact ? '20px' : undefined,
              background: 'transparent',
              border: 'none',
              borderRadius: '999px',
              color: 'var(--text-dark)',
              fontSize: '0.95rem',
              outline: 'none',
              backdropFilter: 'none',
              transition: 'color 0.15s ease',
            }}
            onFocus={() => setIsEditing(true)}
            onBlur={() => setTimeout(() => {
              try {
                // If user typed but didn't explicitly select, auto-pick the top suggestion.
                // This avoids the Toronto fallback persisting when hitting Refresh or clicking away.
                if (isEditing && searchQuery && searchQuery.length >= 2 && suggestions && suggestions.length > 0) {
                  handleSuggestionClick(suggestions[0]);
                  return; // handleSuggestionClick will close the menu and update parent
                }
              } catch (e) { /* no-op */ }
              setIsEditing(false);
              setSuggestions([]);
              setError(null);
            }, 150)}
          />

          {(suggestions.length > 0 || isLoading || error) && (
            <div
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                background: 'var(--popover-bg)',
                WebkitBackdropFilter: 'blur(12px)',
                backdropFilter: 'blur(12px)',
                border: '1px solid var(--surface-border)',
                borderTop: 'none',
                borderRadius: '0 0 10px 10px',
                maxHeight: '220px',
                overflowY: 'auto',
                zIndex: 9999,
                boxShadow: '0 12px 28px rgba(0, 0, 0, 0.12)'
              }}
            >
              {isLoading && (
                <div style={{ padding: '0.5rem', color: 'var(--text-dim)', fontSize: '0.9rem' }}>Searching...</div>
              )}
              {error && (
                <div style={{ padding: '0.5rem', color: '#ff6b6b', fontSize: '0.9rem' }}>
                  {typeof error === 'string' ? error : error?.message || 'An unknown error occurred'}
                </div>
              )}
              {suggestions.map((suggestion, index) => {
                const suggestionKey = suggestion.place_id || `suggestion-${index}`;
                const isInHouse = suggestion.source === 'inhouse';
                return (
                  <div
                    key={suggestionKey}
                    onClick={() => handleSuggestionClick(suggestion)}
                    style={{
                      padding: '0.75rem',
                      cursor: 'pointer',
                      borderBottom: index < suggestions.length - 1 ? '1px solid var(--surface-border)' : 'none',
                      fontSize: '0.95rem',
                      color: 'var(--text-dark)',
                      backgroundColor: 'transparent',
                      transition: 'all 0.2s ease',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'rgba(0, 0, 0, 0.04)';
                      e.currentTarget.style.transform = 'translateY(-1px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'transparent';
                      e.currentTarget.style.transform = 'translateY(0)';
                    }}
                  >
                    <span style={{ color: 'var(--text-dark)', display: 'block', width: '100%' }}>
                      {suggestion.formatted_address || suggestion.name || 'Unknown Location'}
                    </span>
                    {isInHouse && (
                      <span style={{ fontSize: '0.7rem', color: 'var(--dm-cta)', fontWeight: 'bold', marginLeft: '0.5rem' }}>
                        ⚡ TIKO
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
