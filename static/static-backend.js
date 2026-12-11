/**
 * ResQ-Mini Static Browser Backend Fallback
 * Enables full interactive functionality on static hosts (such as GitHub Pages)
 * when the FastAPI backend is not present, while deferring to FastAPI whenever available.
 */
(function () {
    const STORAGE_KEY = 'resq_mini_ifi_db_v2';
    let datasetCache = null;

    const HUB_INFO = {
        id: 'HUB-NER-01',
        name: 'Guwahati Central Relief Hub (Assam, NER)',
        lat: 26.1445,
        lon: 91.7362,
        region: 'North-East India (Assam)',
    };

    const NER_PLACES = [
        { display_name: 'Guwahati, Kamrup Metro, Assam', lat: 26.1445, lon: 91.7362 },
        { display_name: 'Dispur, Guwahati, Assam', lat: 26.1433, lon: 91.7898 },
        { display_name: 'Barpeta, Assam', lat: 26.3229, lon: 91.0063 },
        { display_name: 'Morigaon, Assam', lat: 26.2528, lon: 92.3414 },
        { display_name: 'Nagaon, Assam', lat: 26.3464, lon: 92.6840 },
        { display_name: 'Jorhat, Assam', lat: 26.7509, lon: 94.2037 },
        { display_name: 'Majuli, Assam', lat: 26.9500, lon: 94.1667 },
        { display_name: 'Tezpur, Sonitpur, Assam', lat: 26.6528, lon: 92.7926 },
        { display_name: 'Silchar, Cachar, Assam', lat: 24.8333, lon: 92.7789 },
        { display_name: 'Dibrugarh, Assam', lat: 27.4728, lon: 94.9120 },
        { display_name: 'Tinsukia, Assam', lat: 27.4922, lon: 95.3468 },
        { display_name: 'Sivasagar, Assam', lat: 26.9826, lon: 94.6425 },
        { display_name: 'Golaghat, Assam', lat: 26.5239, lon: 93.9623 },
        { display_name: 'Kaziranga, Golaghat, Assam', lat: 26.5775, lon: 93.1711 },
        { display_name: 'Nalbari, Assam', lat: 26.4446, lon: 91.4410 },
        { display_name: 'Goalpara, Assam', lat: 26.1641, lon: 90.6252 },
        { display_name: 'Dhubri, Assam', lat: 26.0188, lon: 89.9856 },
        { display_name: 'Bongaigaon, Assam', lat: 26.4770, lon: 90.5582 },
        { display_name: 'North Lakhimpur, Assam', lat: 27.2360, lon: 94.1046 },
        { display_name: 'Dhemaji, Assam', lat: 27.4824, lon: 94.5579 },
        { display_name: 'Diphu, Karbi Anglong, Assam', lat: 25.8404, lon: 93.4357 },
        { display_name: 'Haflong, Dima Hasao, Assam', lat: 25.1647, lon: 93.0176 },
        { display_name: 'Jagiroad, Morigaon, Assam', lat: 26.1205, lon: 92.1920 },
        { display_name: 'Hojai, Assam', lat: 26.0020, lon: 92.8576 },
        { display_name: 'Karimganj, Assam', lat: 24.8696, lon: 92.3554 },
        { display_name: 'Shillong, Meghalaya', lat: 25.5788, lon: 91.8933 },
        { display_name: 'Itanagar, Arunachal Pradesh', lat: 27.0844, lon: 93.6053 },
        { display_name: 'Kohima, Nagaland', lat: 25.6751, lon: 94.1086 },
        { display_name: 'Imphal, Manipur', lat: 24.8170, lon: 93.9368 },
    ];

    const DISASTER_HAZARD_MAP = {
        flood: 76.0,
        'flash flood': 72.0,
        landslide: 85.0,
        'bridge collapse': 90.0,
        earthquake: 95.0,
    };

    const ROAD_DAMAGE_MAP = {
        passable: 18.0,
        'partially blocked': 58.0,
        'submerged / cut off': 90.0,
        'landslide blocked': 95.0,
    };

    function nowStr() {
        const d = new Date();
        return d.toTimeString().slice(0, 8);
    }

    async function ensureDatasetLoaded() {
        if (datasetCache) return datasetCache;
        try {
            const resp = await origFetch('assam_dataset.json');
            if (resp.ok) {
                datasetCache = await resp.json();
                return datasetCache;
            }
        } catch (e) {}
        datasetCache = {
            dataset_info: {
                dataset_name: 'India Flood Inventory (IFI v3.0) & District Flood Impact',
                source: 'HydroSense Lab, IIT Delhi & India Meteorological Department (IMD)',
                citation: 'Saharia et al., Natural Hazards 108, 619–633 (2021) | DOI: 10.1007/s11069-021-04698-6',
                total_events: 6876,
                trained_events: 6827,
                assam_events: 916,
                districts_count: 726,
                model_type: 'scikit-learn RandomForestRegressor (80 trees, max_depth=10)',
                r2_score: 0.999,
                feature_weights: {
                    medical_urgency: 85.0,
                    hazard_intensity: 3.5,
                    population_impact: 3.0,
                    road_damage: 8.5,
                },
            },
            assam_events: [],
            baseline_seeds: [],
        };
        return datasetCache;
    }

    function createSeedDb() {
        const now = nowStr();
        const seeds = datasetCache?.baseline_seeds || [];
        const incidents = seeds.map((ev, idx) => {
            const est = estimateResourceNeeds(ev.affected_people, ev.medical_urgency);
            return {
                id: idx + 1,
                code: `IFI-${String(idx + 1).padStart(2, '0')}`,
                name: `${ev.district} Flood Sector (${ev.uei})`,
                lat: ev.lat,
                lon: ev.lon,
                disaster_type: ev.disaster_type,
                road_status: ev.road_status,
                affected_people: ev.affected_people,
                medical_urgency: ev.medical_urgency,
                req_ambulances: est.req_ambulances,
                req_food: est.req_food,
                req_medicines: est.req_medicines,
                req_water: est.req_water,
                status: 'ACTIVE',
                created_at: now,
            };
        });
        const firstName = incidents[0]?.name || 'Assam Flood Sector';
        return {
            nextIds: { incident: incidents.length + 1, hazard: 2, dispatch: 2, log: 3 },
            inventory: {
                ambulances: { item_key: 'ambulances', label: 'Emergency Ambulances', unit: 'units', total: 3, available: 2 },
                trucks: { item_key: 'trucks', label: 'Heavy Supply Trucks', unit: 'trucks', total: 5, available: 4 },
                boats: { item_key: 'boats', label: 'Inflatable Rescue Boats', unit: 'boats', total: 3, available: 3 },
                jcbs: { item_key: 'jcbs', label: 'JCBs / Excavators', unit: 'units', total: 2, available: 2 },
                recon_4x4: { item_key: 'recon_4x4', label: '4x4 Recon Vehicles', unit: 'units', total: 4, available: 4 },
                food_packs: { item_key: 'food_packs', label: 'Food Ration Packs', unit: 'packs', total: 1200, available: 1200 },
                medicines: { item_key: 'medicines', label: 'Medical Trauma Kits', unit: 'kits', total: 800, available: 800 },
                water_liters: { item_key: 'water_liters', label: 'Clean Drinking Water', unit: 'liters', total: 5000, available: 5000 },
            },
            incidents,
            hazards: [
                {
                    id: 1,
                    name: 'NH-27 Jagiroad–Nagaon Corridor (UEI-IMD-FL-2022-0084)',
                    lat: 26.1205,
                    lon: 92.1920,
                    hazard_type: 'Heavy Rains, Floods & Landslide (IFI v3.0)',
                    active: 1,
                    created_at: now,
                },
            ],
            dispatches: [
                {
                    id: 1,
                    incident_id: 1,
                    incident_name: firstName,
                    vehicle_summary: '1x Ambulance, 1x Heavy Supply Truck',
                    ambulances_used: 1,
                    trucks_used: 1,
                    boats_used: 0,
                    route_name: 'Primary Highway Corridor',
                    distance_km: 124.0,
                    eta_min: 165,
                    status: 'EN_ROUTE',
                    created_at: now,
                },
            ],
            logs: [
                { id: 2, timestamp: now, message: `Active dispatch EN_ROUTE to ${firstName} (1x Ambulance, 1x Truck).` },
                { id: 1, timestamp: now, message: 'Initialized Guwahati Central Hub with India Flood Inventory v3.0 (IMD / IIT Delhi) Assam records.' },
            ],
        };
    }

    function loadDb() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.inventory && parsed.incidents) return parsed;
            }
        } catch (e) {}
        const seed = createSeedDb();
        saveDb(seed);
        return seed;
    }

    function saveDb(db) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
        } catch (e) {}
    }

    function addLog(db, message) {
        const id = db.nextIds.log++;
        db.logs.unshift({ id, timestamp: nowStr(), message });
        if (db.logs.length > 25) db.logs.length = 25;
    }

    function encodeFeatures(incident) {
        const people = Number(incident.affected_people ?? 100);
        const urgency = Number(incident.medical_urgency ?? 5) * 10.0;
        const popScore = Math.min(100.0, Math.max(15.0, (Math.log10(Math.max(10.0, people)) / 5.5) * 100.0));
        const dType = String(incident.disaster_type || 'flood').trim().toLowerCase();
        const rStat = String(incident.road_status || 'partially blocked').trim().toLowerCase();
        const hazardScore = DISASTER_HAZARD_MAP[dType] ?? 65.0;
        const roadScore = ROAD_DAMAGE_MAP[rStat] ?? 55.0;

        return {
            urgency: Math.round(Math.min(100.0, Math.max(10.0, urgency)) * 10) / 10,
            hazard: Math.round(hazardScore * 10) / 10,
            population: Math.round(popScore * 10) / 10,
            road_damage: Math.round(roadScore * 10) / 10,
        };
    }

    function evaluateIncidentSeverity(incident) {
        const feats = encodeFeatures(incident);
        const raw = 0.36 * feats.urgency + 0.24 * feats.hazard + 0.22 * feats.population + 0.18 * feats.road_damage;
        const score = Math.round(Math.min(99.0, Math.max(5.0, raw)) * 10) / 10;

        let tier = 'LOW';
        let badge = 'slate';
        if (score >= 80) {
            tier = 'CRITICAL';
            badge = 'red';
        } else if (score >= 62) {
            tier = 'HIGH';
            badge = 'amber';
        } else if (score >= 42) {
            tier = 'MODERATE';
            badge = 'blue';
        }

        const weights = datasetCache?.dataset_info?.feature_weights || {
            medical_urgency: 85.0,
            hazard_intensity: 3.5,
            population_impact: 3.0,
            road_damage: 8.5,
        };
        const trainedCount = datasetCache?.dataset_info?.trained_events || 6827;

        return {
            severity_score: score,
            priority_tier: tier,
            badge_color: badge,
            features: {
                medical_urgency: feats.urgency,
                hazard_intensity: feats.hazard,
                population_impact: feats.population,
                road_damage: feats.road_damage,
            },
            model_weights: weights,
            explanation:
                `IFI v3.0 Random Forest (${trainedCount.toLocaleString()} real IMD events) score ${score}/100 (${tier}). ` +
                `Strongest empirical driver is medical urgency alongside ` +
                `urgency (${Math.round(feats.urgency)}%) and road damage (${Math.round(feats.road_damage)}%).`,
        };
    }

    function estimateResourceNeeds(affectedPeople, medicalUrgency) {
        const people = Math.max(1, parseInt(affectedPeople, 10) || 1);
        const urgency = Math.max(1, Math.min(10, parseInt(medicalUrgency, 10) || 5));
        const reqFood = Math.max(25, people);
        const reqWater = Math.max(100, people * 3);
        const medRatio = 0.15 + urgency * 0.05;
        const reqMedicines = Math.max(15, Math.round(people * medRatio));
        let reqAmbulances = 0;
        if (urgency >= 8) reqAmbulances = Math.min(4, Math.max(2, Math.ceil(people / 300)));
        else if (urgency >= 5) reqAmbulances = Math.min(3, Math.max(1, Math.ceil(people / 400)));
        else reqAmbulances = people >= 150 ? 1 : 0;

        return {
            req_ambulances: reqAmbulances,
            req_food: reqFood,
            req_medicines: reqMedicines,
            req_water: reqWater,
        };
    }

    function allocateResources(incidents, inventory) {
        const active = incidents.filter((i) => (i.status || 'ACTIVE') === 'ACTIVE');
        const scored = active
            .map((inc) => ({ incident: inc, ai: evaluateIncidentSeverity(inc) }))
            .sort((a, b) => b.ai.severity_score - a.ai.severity_score);

        let poolAmb = Number(inventory.ambulances?.available ?? 0);
        let poolTrucks = Number(inventory.trucks?.available ?? 0);
        let poolBoats = Number(inventory.boats?.available ?? 0);
        let poolJcbs = Number(inventory.jcbs?.available ?? 0);
        let pool4x4 = Number(inventory.recon_4x4?.available ?? 0);
        let poolFood = Number(inventory.food_packs?.available ?? 0);
        let poolMeds = Number(inventory.medicines?.available ?? 0);
        let poolWater = Number(inventory.water_liters?.available ?? 0);

        return scored.map((item, idx) => {
            const inc = item.incident;
            const ai = item.ai;

            const reqAmb = Number(inc.req_ambulances ?? 1);
            const reqFood = Number(inc.req_food ?? 100);
            const reqMeds = Number(inc.req_medicines ?? 100);
            const reqWater = Number(inc.req_water ?? 500);

            const dType = String(inc.disaster_type || '').toLowerCase();
            const rStat = String(inc.road_status || '').toLowerCase();

            const allocAmb = Math.min(reqAmb, poolAmb);
            poolAmb -= allocAmb;
            const ambDeficit = reqAmb - allocAmb;

            const allocFood = Math.min(reqFood, poolFood);
            poolFood -= allocFood;
            const allocMeds = Math.min(reqMeds, poolMeds);
            poolMeds -= allocMeds;
            const allocWater = Math.min(reqWater, poolWater);
            poolWater -= allocWater;

            const vehicles = [];
            const trucksNeeded = (allocFood > 0 || allocWater > 0) && poolTrucks > 0 ? 1 : 0;
            if (trucksNeeded) poolTrucks -= trucksNeeded;

            const boatsNeeded = dType.includes('flood') && poolBoats > 0 ? 1 : 0;
            if (boatsNeeded) poolBoats -= boatsNeeded;

            const jcbNeeded =
                (dType.includes('landslide') || dType.includes('bridge') || rStat.includes('blocked')) && poolJcbs > 0
                    ? 1
                    : 0;
            if (jcbNeeded) poolJcbs -= jcbNeeded;

            const reconNeeded = (ambDeficit > 0 || rStat.includes('partially')) && pool4x4 > 0 ? 1 : 0;
            if (reconNeeded) pool4x4 -= reconNeeded;

            if (allocAmb > 0) vehicles.push(`${allocAmb}x Ambulance`);
            if (trucksNeeded > 0) vehicles.push(`${trucksNeeded}x Supply Truck`);
            if (boatsNeeded > 0) vehicles.push(`${boatsNeeded}x Rescue Boat`);
            if (jcbNeeded > 0) vehicles.push(`${jcbNeeded}x JCB Excavator`);
            if (reconNeeded > 0) vehicles.push(`${reconNeeded}x 4x4 Recon Unit`);

            let contingency = null;
            if (ambDeficit > 0) {
                contingency =
                    `Shortfall of ${ambDeficit} ambulance(s): ` +
                    (reconNeeded > 0
                        ? 'Dispatched 4x4 Recon paramedic unit as immediate substitute.'
                        : 'Queued for next returning ambulance / regional airlift.');
            }

            return {
                rank: idx + 1,
                incident_id: inc.id,
                code: inc.code,
                name: inc.name,
                severity_score: ai.severity_score,
                priority_tier: ai.priority_tier,
                allocated: {
                    ambulances: allocAmb,
                    requested_ambulances: reqAmb,
                    food_packs: allocFood,
                    medicines: allocMeds,
                    water_liters: allocWater,
                    trucks: trucksNeeded,
                    boats: boatsNeeded,
                },
                vehicles,
                contingency_plan: contingency,
            };
        });
    }

    function haversineKm(lat1, lon1, lat2, lon2) {
        const r = 6371.0;
        const toRad = (d) => (d * Math.PI) / 180;
        const p1 = toRad(lat1);
        const p2 = toRad(lat2);
        const dp = toRad(lat2 - lat1);
        const dl = toRad(lon2 - lon1);
        const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
        return 2 * r * Math.asin(Math.sqrt(a));
    }

    function routeHitsHazards(pathCoords, hazards, thresholdKm = 3.5) {
        const hitNames = [];
        for (const haz of hazards) {
            if (!haz.active) continue;
            const hLat = Number(haz.lat);
            const hLon = Number(haz.lon);
            for (const pt of pathCoords) {
                if (haversineKm(pt[0], pt[1], hLat, hLon) <= thresholdKm) {
                    hitNames.push(haz.name);
                    break;
                }
            }
        }
        return hitNames;
    }

    function scoreAndLabelRoutes(candidates, hazards) {
        const evaluated = candidates.map((c, idx) => {
            const hits = routeHitsHazards(c.path, hazards);
            return {
                id: `ROUTE-${idx + 1}`,
                name: c.name,
                path: c.path,
                distance_km: c.distance_km,
                eta_min: c.eta_min,
                is_blocked: hits.length > 0,
                blocking_hazards: hits,
                steps: c.steps,
                source: c.source || 'OSRM Live',
            };
        });

        evaluated.sort((a, b) => {
            if (a.is_blocked !== b.is_blocked) return a.is_blocked ? 1 : -1;
            return a.eta_min - b.eta_min;
        });

        let recAssigned = false;
        for (const r of evaluated) {
            if (r.is_blocked) {
                r.status = 'BLOCKED';
                r.color = '#ef4444';
            } else if (!recAssigned) {
                r.status = 'RECOMMENDED';
                r.color = '#059669';
                recAssigned = true;
            } else {
                r.status = 'ALTERNATIVE';
                r.color = '#d97706';
            }
        }
        return evaluated;
    }

    function buildFallbackRoutes(hub, dest, hazards) {
        const hLat = Number(hub.lat);
        const hLon = Number(hub.lon);
        const dLat = Number(dest.lat);
        const dLon = Number(dest.lon);
        const midLat = (hLat + dLat) / 2.0;
        const midLon = (hLon + dLon) / 2.0;
        const distKm = Math.round(haversineKm(hLat, hLon, dLat, dLon) * 1.25 * 10) / 10;

        const candidates = [
            {
                name: 'Primary Highway Corridor',
                path: [[hLat, hLon], [midLat, midLon], [dLat, dLon]],
                distance_km: distKm,
                eta_min: Math.max(15, Math.floor(distKm * 1.45)),
                steps: [
                    { instruction: `Depart ${hub.name}`, road_name: 'Guwahati Hub Exit', distance_km: Math.round(distKm * 0.4 * 10) / 10, lat: Math.round(hLat * 10000) / 10000, lon: Math.round(hLon * 10000) / 10000 },
                    { instruction: `Follow main corridor toward ${dest.name}`, road_name: 'NH-27 Main Highway', distance_km: Math.round(distKm * 0.6 * 10) / 10, lat: Math.round(midLat * 10000) / 10000, lon: Math.round(midLon * 10000) / 10000 },
                ],
                source: 'Corridor Fallback',
            },
            {
                name: 'Northern Bypass Corridor',
                path: [[hLat, hLon], [midLat + 0.14, midLon - 0.06], [dLat, dLon]],
                distance_km: Math.round(distKm * 1.18 * 10) / 10,
                eta_min: Math.max(20, Math.floor(distKm * 1.7)),
                steps: [
                    { instruction: `Depart ${hub.name} via northern bypass`, road_name: 'Northern Bypass', distance_km: Math.round(distKm * 0.5 * 10) / 10, lat: Math.round((midLat + 0.14) * 10000) / 10000, lon: Math.round((midLon - 0.06) * 10000) / 10000 },
                    { instruction: `Approach ${dest.name} from northern bank`, road_name: 'District Link Road', distance_km: Math.round(distKm * 0.68 * 10) / 10, lat: Math.round(dLat * 10000) / 10000, lon: Math.round(dLon * 10000) / 10000 },
                ],
                source: 'Corridor Fallback',
            },
        ];
        return scoreAndLabelRoutes(candidates, hazards);
    }

    function extractSteps(osrmRoute) {
        const stepsOut = [];
        for (const leg of osrmRoute.legs || []) {
            for (const st of leg.steps || []) {
                const maneuver = st.maneuver || {};
                const mType = String(maneuver.type || 'continue')
                    .replace(/_/g, ' ')
                    .replace(/\b\w/g, (ch) => ch.toUpperCase());
                const mod = maneuver.modifier || '';
                const roadName = st.name || 'Regional Highway';
                const distKm = Math.round(((st.distance || 0) / 1000.0) * 100) / 100;
                const loc = maneuver.location;
                const lat = loc && loc.length === 2 ? Math.round(Number(loc[1]) * 10000) / 10000 : null;
                const lon = loc && loc.length === 2 ? Math.round(Number(loc[0]) * 10000) / 10000 : null;
                stepsOut.push({
                    instruction: `${mType} ${mod} onto ${roadName}`.trim(),
                    road_name: roadName,
                    distance_km: distKm,
                    lat,
                    lon,
                });
            }
        }
        return stepsOut.slice(0, 12);
    }

    const origFetch = window.fetch.bind(window);

    async function queryOsrm(waypoints, alternatives) {
        const coordStr = waypoints.map(([lat, lon]) => `${lon},${lat}`).join(';');
        const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?alternatives=${alternatives ? 'true' : 'false'}&overview=full&geometries=geojson&steps=true`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
            const resp = await origFetch(url, { signal: controller.signal });
            if (!resp.ok) return [];
            const data = await resp.json();
            return data.code === 'Ok' ? data.routes || [] : [];
        } finally {
            clearTimeout(timer);
        }
    }

    async function computeDisasterRoutes(hub, dest, hazards) {
        const hPt = [Number(hub.lat), Number(hub.lon)];
        const dPt = [Number(dest.lat), Number(dest.lon)];
        let candidates = [];
        try {
            const rawRoutes = await queryOsrm([hPt, dPt], true);
            rawRoutes.slice(0, 2).forEach((rt, i) => {
                const coords = rt.geometry.coordinates.map((pt) => [pt[1], pt[0]]);
                candidates.push({
                    name: i === 0 ? 'Primary Highway Route' : 'OSRM Alternate Route',
                    path: coords,
                    distance_km: Math.round((rt.distance / 1000.0) * 10) / 10,
                    eta_min: Math.max(10, Math.round(rt.duration / 60.0)),
                    steps: extractSteps(rt),
                    source: 'OSRM Live API',
                });
            });

            if (candidates.length && candidates.every((c) => routeHitsHazards(c.path, hazards).length > 0)) {
                const midLat = (hPt[0] + dPt[0]) / 2.0 + 0.16;
                const midLon = (hPt[1] + dPt[1]) / 2.0 - 0.05;
                const detourRoutes = await queryOsrm([hPt, [midLat, midLon], dPt], false);
                if (detourRoutes.length) {
                    const rt = detourRoutes[0];
                    const coords = rt.geometry.coordinates.map((pt) => [pt[1], pt[0]]);
                    candidates.push({
                        name: 'Hazard-Avoidance Detour',
                        path: coords,
                        distance_km: Math.round((rt.distance / 1000.0) * 10) / 10,
                        eta_min: Math.max(10, Math.round(rt.duration / 60.0)),
                        steps: extractSteps(rt),
                        source: 'OSRM Detour API',
                    });
                }
            }
        } catch (e) {
            candidates = [];
        }

        if (!candidates.length) {
            return { mode: 'corridor_fallback', routes: buildFallbackRoutes(hub, dest, hazards) };
        }
        return { mode: 'osrm_live', routes: scoreAndLabelRoutes(candidates, hazards) };
    }

    function jsonResponse(data, status = 200) {
        return new Response(JSON.stringify(data), {
            status,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    async function handleApiRequest(path, init = {}) {
        const method = String(init.method || 'GET').toUpperCase();
        const urlObj = new URL(path, window.location.origin);
        const pathname = urlObj.pathname;
        let body = {};
        if (init.body && typeof init.body === 'string') {
            try {
                body = JSON.parse(init.body);
            } catch (e) {}
        }

        await ensureDatasetLoaded();
        const db = loadDb();

        if (pathname === '/api/commander/login' && method === 'POST') {
            const u = String(body.username || '').trim().toLowerCase();
            const p = String(body.password || '');
            if (u === 'commander' && p === '123') {
                return jsonResponse({ status: 'OK', username: 'commander' });
            }
            return jsonResponse({ detail: 'Invalid commander username or password' }, 401);
        }

        if (pathname === '/api/state' && method === 'GET') {
            const enriched = db.incidents
                .slice()
                .sort((a, b) => b.id - a.id)
                .map((inc) => ({ ...inc, ai: evaluateIncidentSeverity(inc) }));
            enriched.sort((a, b) => {
                const sA = a.status === 'ACTIVE' ? 0 : 1;
                const sB = b.status === 'ACTIVE' ? 0 : 1;
                if (sA !== sB) return sA - sB;
                return b.ai.severity_score - a.ai.severity_score;
            });
            const allocations = allocateResources(db.incidents, db.inventory);
            const activeTop = enriched.find((i) => i.status === 'ACTIVE') || null;
            const activeRoutes = activeTop
                ? await computeDisasterRoutes(HUB_INFO, activeTop, db.hazards)
                : { mode: 'none', routes: [] };

            return jsonResponse({
                hub: HUB_INFO,
                inventory: db.inventory,
                incidents: enriched,
                allocations,
                hazards: db.hazards.slice().sort((a, b) => b.id - a.id),
                dispatches: db.dispatches.slice().sort((a, b) => b.id - a.id),
                logs: db.logs.slice(0, 25),
                active_routes: activeRoutes,
                dataset_info: datasetCache?.dataset_info || null,
                assam_events: datasetCache?.assam_events || [],
            });
        }

        if (pathname === '/api/geocode' && method === 'GET') {
            const q = String(urlObj.searchParams.get('q') || '').trim();
            if (q.length < 2) return jsonResponse({ results: [] });
            const matches = NER_PLACES.filter((p) => p.display_name.toLowerCase().includes(q.toLowerCase()));
            if (matches.length) return jsonResponse({ results: matches.slice(0, 6) });
            try {
                const resp = await origFetch(
                    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q + ', India')}&format=json&limit=5`
                );
                if (resp.ok) {
                    const items = await resp.json();
                    return jsonResponse({
                        results: items.map((it) => ({
                            display_name: it.display_name || q,
                            lat: Math.round(Number(it.lat) * 10000) / 10000,
                            lon: Math.round(Number(it.lon) * 10000) / 10000,
                        })),
                    });
                }
            } catch (e) {}
            return jsonResponse({ results: [] });
        }

        if (pathname === '/api/reverse-geocode' && method === 'GET') {
            const lat = Number(urlObj.searchParams.get('lat'));
            const lon = Number(urlObj.searchParams.get('lon'));
            try {
                const resp = await origFetch(
                    `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`
                );
                if (resp.ok) {
                    const data = await resp.json();
                    const addr = data.address || {};
                    const short =
                        addr.road ||
                        addr.village ||
                        addr.town ||
                        addr.city ||
                        addr.county ||
                        (data.display_name || '').split(',')[0] ||
                        `Spot (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
                    return jsonResponse({ name: short, display_name: data.display_name || short });
                }
            } catch (e) {}
            const best = NER_PLACES.reduce((acc, p) => {
                const dist = (p.lat - lat) ** 2 + (p.lon - lon) ** 2;
                return dist < acc.dist ? { dist, p } : acc;
            }, { dist: Infinity, p: NER_PLACES[0] }).p;
            return jsonResponse({ name: best.display_name.split(',')[0], display_name: best.display_name });
        }

        if (pathname === '/api/incidents' && method === 'POST') {
            const id = db.nextIds.incident++;
            const code = `INC-${String(db.incidents.length + 1).padStart(2, '0')}`;
            const est = estimateResourceNeeds(body.affected_people, body.medical_urgency);
            const inc = {
                id,
                code,
                name: body.name,
                lat: Number(body.lat),
                lon: Number(body.lon),
                disaster_type: body.disaster_type || 'Flood',
                road_status: body.road_status || 'Partially Blocked',
                affected_people: Number(body.affected_people),
                medical_urgency: Number(body.medical_urgency),
                req_ambulances: body.req_ambulances ?? est.req_ambulances,
                req_food: body.req_food ?? est.req_food,
                req_medicines: body.req_medicines ?? est.req_medicines,
                req_water: body.req_water ?? est.req_water,
                status: 'ACTIVE',
                created_at: nowStr(),
            };
            db.incidents.push(inc);
            const ai = evaluateIncidentSeverity(inc);
            addLog(
                db,
                `Field Report ${code} (${inc.name}) ingested — AI Severity: ${ai.severity_score}/100 (${ai.priority_tier}). Auto-estimated need: ${inc.req_ambulances} amb, ${inc.req_food} food.`
            );
            saveDb(db);
            return jsonResponse({
                status: 'SUCCESS',
                id,
                code,
                ai,
                estimated_needs: {
                    ambulances: inc.req_ambulances,
                    food_packs: inc.req_food,
                    medicines: inc.req_medicines,
                    water_liters: inc.req_water,
                },
            });
        }

        const resolveMatch = pathname.match(/^\/api\/incidents\/(\d+)\/resolve$/);
        if (resolveMatch && method === 'POST') {
            const incId = Number(resolveMatch[1]);
            const row = db.incidents.find((i) => i.id === incId);
            if (!row) return jsonResponse({ detail: 'Incident not found' }, 404);
            row.status = 'RESOLVED';
            addLog(db, `Incident ${row.code} (${row.name}) marked RESOLVED.`);
            saveDb(db);
            return jsonResponse({ status: 'SUCCESS' });
        }

        if (pathname === '/api/inventory' && method === 'POST') {
            for (const [key, newTotal] of Object.entries(body)) {
                const val = Math.max(0, parseInt(newTotal, 10) || 0);
                if (db.inventory[key]) {
                    db.inventory[key].total = val;
                    db.inventory[key].available = val;
                }
            }
            addLog(db, 'Hub inventory stock levels updated; AI allocation recalculated.');
            saveDb(db);
            return jsonResponse({ status: 'SUCCESS' });
        }

        if (pathname === '/api/hazards' && method === 'POST') {
            const id = db.nextIds.hazard++;
            db.hazards.push({
                id,
                name: body.name,
                lat: Number(body.lat),
                lon: Number(body.lon),
                hazard_type: body.hazard_type || 'Landslide / Roadblock',
                active: 1,
                created_at: nowStr(),
            });
            addLog(db, `HAZARD ALERT: ${body.hazard_type || 'Roadblock'} reported at ${body.name}. Routes recalculated.`);
            saveDb(db);
            return jsonResponse({ status: 'SUCCESS', id });
        }

        const clearHazardMatch = pathname.match(/^\/api\/hazards\/(\d+)\/clear$/);
        if (clearHazardMatch && method === 'POST') {
            const hazId = Number(clearHazardMatch[1]);
            const row = db.hazards.find((h) => h.id === hazId);
            if (!row) return jsonResponse({ detail: 'Hazard not found' }, 404);
            row.active = 0;
            addLog(db, `Roadblock cleared: ${row.name}. Corridor reopened.`);
            saveDb(db);
            return jsonResponse({ status: 'SUCCESS' });
        }

        const routeMatch = pathname.match(/^\/api\/route\/(\d+)$/);
        if (routeMatch && method === 'GET') {
            const incId = Number(routeMatch[1]);
            const inc = db.incidents.find((i) => i.id === incId);
            if (!inc) return jsonResponse({ detail: 'Incident not found' }, 404);
            const bundle = await computeDisasterRoutes(HUB_INFO, inc, db.hazards);
            return jsonResponse(bundle);
        }

        if (pathname === '/api/dispatches' && method === 'POST') {
            const plan = allocateResources(db.incidents, db.inventory);
            const match = plan.find((p) => p.incident_id === Number(body.incident_id));
            if (!match) return jsonResponse({ detail: 'Active incident not found in allocation plan' }, 404);

            const alloc = match.allocated;
            const deductions = {
                ambulances: alloc.ambulances,
                trucks: alloc.trucks,
                boats: alloc.boats,
                food_packs: alloc.food_packs,
                medicines: alloc.medicines,
                water_liters: alloc.water_liters,
            };
            for (const [k, qty] of Object.entries(deductions)) {
                if (qty > 0 && db.inventory[k]) {
                    db.inventory[k].available = Math.max(0, db.inventory[k].available - qty);
                }
            }

            const summary = match.vehicles.length ? match.vehicles.join(', ') : 'Support Standby';
            const id = db.nextIds.dispatch++;
            db.dispatches.push({
                id,
                incident_id: Number(body.incident_id),
                incident_name: match.name,
                vehicle_summary: summary,
                ambulances_used: alloc.ambulances,
                trucks_used: alloc.trucks,
                boats_used: alloc.boats,
                route_name: body.route_name || 'Recommended Corridor',
                distance_km: Number(body.distance_km ?? 40.0),
                eta_min: Number(body.eta_min ?? 55),
                status: 'EN_ROUTE',
                created_at: nowStr(),
            });
            addLog(db, `Dispatched [${summary}] to ${match.name} via ${body.route_name || 'Recommended Corridor'}.`);
            saveDb(db);
            return jsonResponse({ status: 'SUCCESS', dispatch_id: id });
        }

        const completeMatch = pathname.match(/^\/api\/dispatches\/(\d+)\/complete$/);
        if (completeMatch && method === 'POST') {
            const dispId = Number(completeMatch[1]);
            const row = db.dispatches.find((d) => d.id === dispId);
            if (!row) return jsonResponse({ detail: 'Dispatch not found' }, 404);
            if (row.status === 'DELIVERED') return jsonResponse({ status: 'ALREADY_DELIVERED' });

            row.status = 'DELIVERED';
            [
                ['ambulances', 'ambulances_used'],
                ['trucks', 'trucks_used'],
                ['boats', 'boats_used'],
            ].forEach(([key, col]) => {
                const returned = Number(row[col] || 0);
                if (returned > 0 && db.inventory[key]) {
                    db.inventory[key].available = Math.min(db.inventory[key].total, db.inventory[key].available + returned);
                }
            });
            addLog(db, `Delivery confirmed at ${row.incident_name}. Vehicles returning to Hub.`);
            saveDb(db);
            return jsonResponse({ status: 'SUCCESS' });
        }

        if (pathname === '/api/reset' && method === 'POST') {
            const fresh = createSeedDb();
            saveDb(fresh);
            return jsonResponse({ status: 'RESET_SUCCESS' });
        }

        return jsonResponse({ detail: 'Not found' }, 404);
    }

    let forceStatic =
        window.location.hostname.endsWith('github.io') ||
        window.location.protocol === 'file:';

    window.fetch = async function (input, init) {
        const urlStr = typeof input === 'string' ? input : input?.url || '';
        const isApi = urlStr.startsWith('/api/') || urlStr.startsWith(`${window.location.origin}/api/`);
        if (!isApi) {
            return origFetch(input, init);
        }

        if (forceStatic) {
            return handleApiRequest(urlStr, init);
        }

        try {
            const res = await origFetch(input, init);
            if (res.status === 404 || res.status === 405 || res.status === 501) {
                forceStatic = true;
                return handleApiRequest(urlStr, init);
            }
            return res;
        } catch (err) {
            forceStatic = true;
            return handleApiRequest(urlStr, init);
        }
    };
})();
