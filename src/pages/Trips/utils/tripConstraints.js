/**
 * Utilitaires de validation des contraintes d'affectation des trajets.
 *
 * Règles métier appliquées :
 * 1. Non-ubiquité / chevauchement horaire : un bus ou un chauffeur ne peut pas
 *    être assigné à deux trajets actifs dont les horaires se chevauchent
 *    (y compris un trajet qui se prolonge après minuit, ou un trajet en cours
 *    comme 07h30 + 45 min qui empêche un départ à 08h00).
 * 2. Continuité géographique : à la fin d'un trajet, un bus ou un chauffeur se
 *    trouve à la station d'arrivée ; il ne peut pas repartir instantanément
 *    d'une autre station (ni parcourir une distance entre deux stations en un
 *    temps irréaliste).
 * 3. Disponibilité opérationnelle : un bus en maintenance, un chauffeur bloqué,
 *    ou un itinéraire utilisant une station en maintenance/inactive ne peut
 *    pas être affecté à un trajet programmé ou en cours.
 */

const REPOSITION_SPEED_KMH = 60; // Vitesse max réaliste de transfert à vide entre deux stations
const MIN_TRANSFER_BUFFER_MINUTES = 5;

export const normalizeTripDate = (value) => {
    if (!value) return '';
    const str = String(value).trim();
    return str.length >= 10 ? str.substring(0, 10) : str;
};

export const parseTimeToMinutes = (value) => {
    if (!value) return null;
    const match = String(value).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (
        Number.isNaN(hours) ||
        Number.isNaN(minutes) ||
        hours < 0 ||
        hours > 23 ||
        minutes < 0 ||
        minutes > 59
    ) {
        return null;
    }
    return hours * 60 + minutes;
};

export const toAbsoluteMinutes = (dateStr, timeStr) => {
    const normDate = normalizeTripDate(dateStr);
    const timeMinutes = parseTimeToMinutes(timeStr);
    if (!normDate || timeMinutes === null) return null;

    const parts = normDate.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    const [year, month, day] = parts;
    const dayMinutes = Date.UTC(year, month - 1, day) / 60000;
    return dayMinutes + timeMinutes;
};

export const formatMinutesToTime = (totalMinutes) => {
    if (totalMinutes === null || totalMinutes === undefined || Number.isNaN(totalMinutes)) {
        return '--:--';
    }
    const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
    const h = String(Math.floor(normalized / 60)).padStart(2, '0');
    const m = String(normalized % 60).padStart(2, '0');
    return `${h}:${m}`;
};

export const formatDateFr = (dateStr) => {
    const norm = normalizeTripDate(dateStr);
    const parts = norm.split('-');
    if (parts.length !== 3) return norm;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

export const extractTripFields = (trip = {}) => ({
    tripId: trip.trip_id ?? trip.tripId ?? trip.id ?? null,
    busId: trip.bus_id ?? trip.busId ?? '',
    driverId: trip.driver_id ?? trip.driverId ?? '',
    itineraryId: trip.itinerary_id ?? trip.itineraryId ?? '',
    tripDate: normalizeTripDate(trip.trip_date ?? trip.tripDate ?? ''),
    departureTime: trip.schedule_departure ?? trip.scheduleDeparture ?? '',
    status: trip.trip_status ?? trip.status ?? 'PROGRAMME',
});

export const extractItineraryFields = (itinerary = {}) => {
    const durationRaw = itinerary.estimated_duration ?? itinerary.estimatedDuration ?? itinerary.duration ?? 0;
    const durationMinutes = Number(durationRaw);
    const distanceRaw = itinerary.distance ?? 0;
    const distanceKm = Number(distanceRaw);
    return {
        id: itinerary.itinerary_id ?? itinerary.itinaryId ?? itinerary.itinary_id ?? itinerary.id ?? '',
        name: itinerary.itinerary_name ?? itinerary.itinary_name ?? itinerary.itenary_name ?? 'Itinéraire inconnu',
        departureStationId: itinerary.departure_station ?? itinerary.departureStation ?? '',
        arrivalStationId: itinerary.arrival_station ?? itinerary.arrivalStation ?? '',
        durationMinutes: Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 0,
        distanceKm: Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 0,
    };
};

const normalizeStatus = (status) => String(status || '').trim().toLowerCase();

export const isBusUnavailableStatus = (status) => {
    const s = normalizeStatus(status);
    return ['en maintenance', 'maintenance', 'in_maintenance', 'inactive', 'hors service', 'out_of_service'].includes(s);
};

export const isDriverUnavailableStatus = (status) => {
    const s = normalizeStatus(status);
    return ['blocked', 'bloqué', 'bloque', 'inactive', 'suspended', 'suspendu'].includes(s);
};

export const isStationUnavailableStatus = (status) => {
    const s = normalizeStatus(status);
    return ['en maintenance', 'maintenance', 'in_maintenance', 'inactive', 'inactif'].includes(s);
};

/**
 * Détermine si deux trajets (exprimés en minutes absolues) ont un conflit horaire :
 * - même minute exacte de départ, OU
 * - chevauchement des intervalles [départ, départ + durée estimée).
 */
export const doTimesConflict = (startA, durationA, startB, durationB) => {
    if (startA === null || startB === null) return false;
    if (startA === startB) return true;

    const endA = durationA > 0 ? startA + durationA : null;
    const endB = durationB > 0 ? startB + durationB : null;

    if (endA !== null && endB !== null) {
        return startA < endB && startB < endA;
    }
    if (endA !== null) {
        return startB >= startA && startB < endA;
    }
    if (endB !== null) {
        return startA >= startB && startA < endB;
    }
    return false;
};

const toRadians = (deg) => (deg * Math.PI) / 180;

export const computeDistanceKm = (stationA, stationB) => {
    if (!stationA || !stationB) return null;
    if (stationA.latitude == null || stationA.longitude == null || stationB.latitude == null || stationB.longitude == null) {
        return null;
    }
    const lat1 = Number(stationA.latitude);
    const lon1 = Number(stationA.longitude);
    const lat2 = Number(stationB.latitude);
    const lon2 = Number(stationB.longitude);
    if ([lat1, lon1, lat2, lon2].some(Number.isNaN)) {
        return null;
    }

    const R = 6371;
    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const getStationName = (stationId, stationMap = {}) => {
    if (!stationId) return '';
    const entry = stationMap[String(stationId)];
    if (!entry) return String(stationId);
    return typeof entry === 'string' ? entry : (entry.stationName || entry.name || String(stationId));
};

const getStationObj = (stationId, stationMap = {}) => {
    if (!stationId) return null;
    const entry = stationMap[String(stationId)];
    return entry && typeof entry === 'object' ? entry : null;
};

const buildItineraryMetaSuffix = (itinerary) => {
    if (!itinerary) return '';
    const parts = [];
    if (itinerary.distanceKm > 0) parts.push(`${itinerary.distanceKm} km`);
    if (itinerary.durationMinutes > 0) parts.push(`${itinerary.durationMinutes} min`);
    return parts.length > 0 ? ` (${parts.join(', ')})` : '';
};

const buildOverlapConflictDetail = ({
    resourceType,
    existingTrip,
    existingItinerary,
    candidateItinerary,
    existingStart,
    candidateStart,
    stationMap,
}) => {
    const resourceLabel = resourceType === 'bus' ? 'ce bus' : 'ce chauffeur';
    const resourceSubject = resourceType === 'bus' ? 'Un bus' : 'Un chauffeur';
    const dateLabel = formatDateFr(existingTrip.tripDate);
    const existingTimeLabel = formatMinutesToTime(existingStart);
    const candidateTimeLabel = formatMinutesToTime(candidateStart);

    const existingDepId = existingItinerary?.departureStationId || '';
    const candidateDepId = candidateItinerary?.departureStationId || '';
    const existingDepName = getStationName(existingDepId, stationMap);
    const candidateDepName = getStationName(candidateDepId, stationMap);
    const itiName = existingItinerary?.name || 'autre itinéraire';
    const itiMeta = buildItineraryMetaSuffix(existingItinerary);

    const differentDepartureStations =
        Boolean(existingDepId && candidateDepId && String(existingDepId) !== String(candidateDepId));

    const departureClause = existingDepName ? ` au départ de « ${existingDepName} »` : '';
    const isExactSameTime = existingStart === candidateStart;
    const existingDuration = existingItinerary?.durationMinutes ?? 0;
    const endTimeLabel = existingDuration > 0
        ? formatMinutesToTime(existingStart + existingDuration)
        : null;

    let message;
    if (isExactSameTime && differentDepartureStations) {
        message = `Impossible : ${resourceLabel} est déjà assigné au trajet « ${itiName} » le ${dateLabel} à ${existingTimeLabel}${departureClause}. ${resourceSubject} ne peut pas quitter deux endroits différents (« ${existingDepName} » et « ${candidateDepName} ») à la même heure le même jour.`;
    } else if (isExactSameTime) {
        message = `Impossible : ${resourceLabel} est déjà assigné au trajet « ${itiName} » le ${dateLabel} à ${existingTimeLabel}${departureClause}. ${resourceSubject} ne peut pas effectuer deux trajets à la même heure le même jour.`;
    } else if (endTimeLabel && candidateStart > existingStart) {
        message = `Conflit horaire : ${resourceLabel} est déjà en course sur « ${itiName} »${itiMeta} le ${dateLabel} de ${existingTimeLabel} à ${endTimeLabel}${departureClause} ; sa course n'est pas encore terminée à ${candidateTimeLabel}.`;
    } else {
        const candEndLabel = candidateItinerary?.durationMinutes > 0
            ? formatMinutesToTime(candidateStart + candidateItinerary.durationMinutes)
            : null;
        const candInterval = candEndLabel ? `de ${candidateTimeLabel} à ${candEndLabel}` : `à ${candidateTimeLabel}`;
        message = `Conflit horaire : ce trajet (${candInterval}) empiète sur « ${itiName} »${itiMeta} prévu le ${dateLabel} à ${existingTimeLabel}${departureClause}.`;
    }

    return {
        type: 'overlap',
        resourceType,
        trip: existingTrip,
        itineraryName: itiName,
        departureStationId: existingDepId,
        departureStationName: existingDepName,
        existingTime: existingTimeLabel,
        endTime: endTimeLabel,
        differentDepartureStations,
        isExactSameTime,
        message,
    };
};

/**
 * Vérifie la continuité géographique entre un trajet qui finit et le suivant :
 * si l'arrivée du premier trajet diffère du départ du second, il faut un
 * délai minimal réaliste pour rejoindre l'autre station (et jamais 0 min).
 */
const checkPairContinuity = ({
    resourceType,
    earlierTrip,
    earlierIti,
    earlierStart,
    laterTrip,
    laterIti,
    laterStart,
    stationMap,
}) => {
    if (!earlierIti || !laterIti || earlierIti.durationMinutes <= 0) return null;

    const earlierEnd = earlierStart + earlierIti.durationMinutes;
    const gap = laterStart - earlierEnd;
    if (gap < 0) return null;

    const arrId = earlierIti.arrivalStationId;
    const depId = laterIti.departureStationId;
    if (!arrId || !depId || String(arrId) === String(depId)) {
        return null;
    }

    const arrStationObj = getStationObj(arrId, stationMap);
    const depStationObj = getStationObj(depId, stationMap);
    const arrName = getStationName(arrId, stationMap);
    const depName = getStationName(depId, stationMap);
    const distKm = computeDistanceKm(arrStationObj, depStationObj);

    let requiredMinutes;
    if (distKm !== null) {
        if (distKm < 0.2) return null;
        requiredMinutes = Math.max(
            MIN_TRANSFER_BUFFER_MINUTES,
            Math.ceil((distKm / REPOSITION_SPEED_KMH) * 60) + MIN_TRANSFER_BUFFER_MINUTES
        );
    } else if (gap >= 15) {
        return null;
    } else {
        requiredMinutes = 15;
    }

    if (gap >= requiredMinutes) return null;

    const resourceLabel = resourceType === 'bus' ? 'ce bus' : 'ce chauffeur';
    const arrTime = formatMinutesToTime(earlierEnd);
    const depTime = formatMinutesToTime(laterStart);
    const distNote = distKm !== null ? ` (~${distKm.toFixed(1)} km, ~${requiredMinutes} min nécessaires)` : '';

    const message = `Continuité impossible : ${resourceLabel} termine « ${earlierIti.name} » à « ${arrName} » à ${arrTime} et ne peut pas repartir de « ${depName} » à ${depTime}${distNote}.`;

    return {
        type: 'continuity',
        resourceType,
        trip: earlierTrip.tripId === '__candidate__' ? laterTrip : earlierTrip,
        existingTime: arrTime,
        departureStationName: arrName,
        message,
    };
};

const evaluateResourceAgainstTrip = ({
    resourceType,
    candStart,
    candIti,
    existing,
    existingStart,
    existingIti,
    stationMap,
}) => {
    const candDuration = candIti?.durationMinutes ?? 0;
    const existingDuration = existingIti?.durationMinutes ?? 0;

    if (doTimesConflict(candStart, candDuration, existingStart, existingDuration)) {
        return buildOverlapConflictDetail({
            resourceType,
            existingTrip: existing,
            existingItinerary: existingIti,
            candidateItinerary: candIti,
            existingStart,
            candidateStart: candStart,
            stationMap,
        });
    }

    // Continuité : trajet existant AVANT le candidat
    if (existingDuration > 0 && existingStart + existingDuration <= candStart) {
        const continuityBefore = checkPairContinuity({
            resourceType,
            earlierTrip: existing,
            earlierIti: existingIti,
            earlierStart: existingStart,
            laterTrip: { tripId: '__candidate__' },
            laterIti: candIti,
            laterStart: candStart,
            stationMap,
        });
        if (continuityBefore) return continuityBefore;
    }

    // Continuité : candidat AVANT le trajet existant
    if (candDuration > 0 && candStart + candDuration <= existingStart) {
        const continuityAfter = checkPairContinuity({
            resourceType,
            earlierTrip: { tripId: '__candidate__' },
            earlierIti: candIti,
            earlierStart: candStart,
            laterTrip: existing,
            laterIti: existingIti,
            laterStart: existingStart,
            stationMap,
        });
        if (continuityAfter) return continuityAfter;
    }

    return null;
};

/**
 * Vérifie toutes les contraintes d'affectation pour un trajet candidat.
 */
export const findTripConflicts = ({
    candidate,
    trips = [],
    itineraryMap = {},
    stationMap = {},
    busMap = {},
    driverMap = {},
    excludeTripId = null,
}) => {
    const cand = extractTripFields(candidate);
    const emptyResult = {
        busConflict: null,
        driverConflict: null,
        itineraryConflict: null,
        hasConflict: false,
        errors: {},
    };

    if (cand.status === 'ANNULE') {
        return emptyResult;
    }

    const isActiveTrip = cand.status === 'PROGRAMME' || cand.status === 'EN_COURS';

    let busConflict = null;
    let driverConflict = null;
    let itineraryConflict = null;

    // 1. Contraintes de statut opérationnel (bus en maintenance, chauffeur bloqué, station inactive)
    if (isActiveTrip) {
        const selectedBus = cand.busId ? busMap[String(cand.busId)] : null;
        if (selectedBus && isBusUnavailableStatus(selectedBus.status)) {
            busConflict = {
                type: 'status',
                resourceType: 'bus',
                message: `Bus indisponible : ce bus est actuellement « ${selectedBus.status} » et ne peut pas être affecté à un trajet.`,
            };
        }

        const selectedDriver = cand.driverId ? driverMap[String(cand.driverId)] : null;
        if (selectedDriver && isDriverUnavailableStatus(selectedDriver.status)) {
            driverConflict = {
                type: 'status',
                resourceType: 'driver',
                message: `Chauffeur indisponible : ce chauffeur est actuellement bloqué (${selectedDriver.status}) et ne peut pas être affecté.`,
            };
        }

        const candItiRaw = cand.itineraryId ? itineraryMap[String(cand.itineraryId)] : null;
        if (candItiRaw) {
            const candIti = extractItineraryFields(candItiRaw);
            const depStation = getStationObj(candIti.departureStationId, stationMap);
            const arrStation = getStationObj(candIti.arrivalStationId, stationMap);

            if (depStation && isStationUnavailableStatus(depStation.status)) {
                itineraryConflict = {
                    type: 'station_status',
                    message: `Station indisponible : la station de départ « ${getStationName(candIti.departureStationId, stationMap)} » est actuellement « ${depStation.status} ».`,
                };
            } else if (arrStation && isStationUnavailableStatus(arrStation.status)) {
                itineraryConflict = {
                    type: 'station_status',
                    message: `Station indisponible : la station d'arrivée « ${getStationName(candIti.arrivalStationId, stationMap)} » est actuellement « ${arrStation.status} ».`,
                };
            }
        }
    }

    // 2. Contraintes temporelles & géographiques par rapport aux trajets existants
    const candStart = toAbsoluteMinutes(cand.tripDate, cand.departureTime);
    if (candStart !== null) {
        const candItiRaw = cand.itineraryId ? itineraryMap[String(cand.itineraryId)] : null;
        const candIti = candItiRaw ? extractItineraryFields(candItiRaw) : null;

        for (const rawTrip of trips) {
            const existing = extractTripFields(rawTrip);

            if (excludeTripId !== null && excludeTripId !== undefined && excludeTripId !== '' &&
                existing.tripId !== null && String(existing.tripId) === String(excludeTripId)) {
                continue;
            }

            if (existing.status === 'ANNULE') {
                continue;
            }

            const existingStart = toAbsoluteMinutes(existing.tripDate, existing.departureTime);
            if (existingStart === null || Math.abs(existingStart - candStart) > 1440) {
                continue;
            }

            const existingItiRaw = existing.itineraryId ? itineraryMap[String(existing.itineraryId)] : null;
            const existingIti = existingItiRaw ? extractItineraryFields(existingItiRaw) : null;

            if (!busConflict && cand.busId && existing.busId && String(existing.busId) === String(cand.busId)) {
                busConflict = evaluateResourceAgainstTrip({
                    resourceType: 'bus',
                    candStart,
                    candIti,
                    existing,
                    existingStart,
                    existingIti,
                    stationMap,
                });
            }

            if (!driverConflict && cand.driverId && existing.driverId && String(existing.driverId) === String(cand.driverId)) {
                driverConflict = evaluateResourceAgainstTrip({
                    resourceType: 'driver',
                    candStart,
                    candIti,
                    existing,
                    existingStart,
                    existingIti,
                    stationMap,
                });
            }

            if (busConflict && driverConflict) break;
        }
    }

    const errors = {};
    if (busConflict) errors.bus_id = busConflict.message;
    if (driverConflict) errors.driver_id = driverConflict.message;
    if (itineraryConflict) errors.itinerary_id = itineraryConflict.message;

    return {
        busConflict,
        driverConflict,
        itineraryConflict,
        hasConflict: Boolean(busConflict || driverConflict || itineraryConflict),
        errors,
    };
};

/**
 * Calcule les bus et chauffeurs indisponibles pour une date, une heure,
 * un itinéraire et un statut donnés (statut + chevauchement + continuité).
 */
export const getResourceAvailability = ({
    tripDate,
    scheduleDeparture,
    itineraryId,
    tripStatus = 'PROGRAMME',
    trips = [],
    buses = [],
    drivers = [],
    itineraryMap = {},
    stationMap = {},
    excludeTripId = null,
}) => {
    const busyBuses = new Map();
    const busyDrivers = new Map();

    if (tripStatus === 'ANNULE') {
        return { busyBuses, busyDrivers };
    }

    const isActiveTrip = tripStatus === 'PROGRAMME' || tripStatus === 'EN_COURS';

    if (isActiveTrip) {
        for (const b of buses) {
            if (isBusUnavailableStatus(b.status)) {
                busyBuses.set(String(b.id), {
                    type: 'status',
                    reasonLabel: b.status || 'En maintenance',
                    message: `Bus indisponible (${b.status})`,
                });
            }
        }
        for (const d of drivers) {
            if (isDriverUnavailableStatus(d.status)) {
                busyDrivers.set(String(d.id), {
                    type: 'status',
                    reasonLabel: 'Bloqué',
                    message: `Chauffeur bloqué (${d.status})`,
                });
            }
        }
    }

    const candStart = toAbsoluteMinutes(tripDate, scheduleDeparture);
    if (candStart === null) {
        return { busyBuses, busyDrivers };
    }

    const candItiRaw = itineraryId ? itineraryMap[String(itineraryId)] : null;
    const candIti = candItiRaw ? extractItineraryFields(candItiRaw) : null;

    for (const rawTrip of trips) {
        const existing = extractTripFields(rawTrip);

        if (excludeTripId !== null && excludeTripId !== undefined && excludeTripId !== '' &&
            existing.tripId !== null && String(existing.tripId) === String(excludeTripId)) {
            continue;
        }

        if (existing.status === 'ANNULE') {
            continue;
        }

        const existingStart = toAbsoluteMinutes(existing.tripDate, existing.departureTime);
        if (existingStart === null || Math.abs(existingStart - candStart) > 1440) {
            continue;
        }

        const existingItiRaw = existing.itineraryId ? itineraryMap[String(existing.itineraryId)] : null;
        const existingIti = existingItiRaw ? extractItineraryFields(existingItiRaw) : null;

        if (existing.busId && !busyBuses.has(String(existing.busId))) {
            const busIssue = evaluateResourceAgainstTrip({
                resourceType: 'bus',
                candStart,
                candIti,
                existing,
                existingStart,
                existingIti,
                stationMap,
            });
            if (busIssue) busyBuses.set(String(existing.busId), busIssue);
        }

        if (existing.driverId && !busyDrivers.has(String(existing.driverId))) {
            const driverIssue = evaluateResourceAgainstTrip({
                resourceType: 'driver',
                candStart,
                candIti,
                existing,
                existingStart,
                existingIti,
                stationMap,
            });
            if (driverIssue) busyDrivers.set(String(existing.driverId), driverIssue);
        }
    }

    return { busyBuses, busyDrivers };
};

export const formatResourceOptionLabel = (baseLabel, busyConflict) => {
    if (!busyConflict) return baseLabel;
    if (busyConflict.type === 'status') {
        return `${baseLabel} — Indisponible (${busyConflict.reasonLabel})`;
    }
    const timeRange = busyConflict.endTime
        ? `${busyConflict.existingTime}–${busyConflict.endTime}`
        : busyConflict.existingTime;
    const stationPart = busyConflict.departureStationName
        ? ` · ${busyConflict.departureStationName}`
        : '';
    return `${baseLabel} — Indisponible (${timeRange}${stationPart})`;
};

export const isDepartureInPast = (tripDate, scheduleDeparture, nowMs = Date.now()) => {
    const normDate = normalizeTripDate(tripDate);
    const timeMin = parseTimeToMinutes(scheduleDeparture);
    if (!normDate || timeMin === null) return false;
    const parts = normDate.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return false;
    const [year, month, day] = parts;
    const h = Math.floor(timeMin / 60);
    const m = timeMin % 60;
    const localTs = new Date(year, month - 1, day, h, m, 0, 0).getTime();
    return localTs < nowMs;
};
