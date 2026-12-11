const App = {
    state: null,
    role: null,
    commanderAuthed: sessionStorage.getItem('resq_cmd_authed') === '1',
    activeTab: 'overview',
    selectedIncidentId: null,
    routedIncidentId: null,
    currentRoutes: [],
    map: null,
    mapLayers: [],
    pickerMap: null,
    pickerMarker: null,
    vehicleTimer: null,
    vehicleMarker: null,
    journeyActive: false,

    async init() {
        this.bindForms();
        this.updateAutoEstimatePreview();
        this.updateCommanderAuthUI();
        await this.refresh();
    },

    updateCommanderAuthUI() {
        const lock = document.getElementById('cmdLockIcon');
        const logoutBtn = document.getElementById('btnCmdLogout');
        if (lock) lock.classList.toggle('hidden', this.commanderAuthed);
        if (logoutBtn) logoutBtn.classList.toggle('hidden', !this.commanderAuthed);
    },

    enterFieldDirect() {
        this.setRole('field');
    },

    openCommanderLogin() {
        if (this.commanderAuthed) {
            this.setRole('commander');
            return;
        }
        document.getElementById('roleModal').classList.remove('hidden');
        document.getElementById('roleChoicePane').classList.add('hidden');
        document.getElementById('commanderLoginPane').classList.remove('hidden');
        document.getElementById('cmdLoginError').classList.add('hidden');
        document.getElementById('cmdUser').focus();
    },

    backToRoleChoice() {
        document.getElementById('roleChoicePane').classList.remove('hidden');
        document.getElementById('commanderLoginPane').classList.add('hidden');
        document.getElementById('cmdLoginError').classList.add('hidden');
    },

    async autoFillAndLogin() {
        document.getElementById('cmdUser').value = 'commander';
        document.getElementById('cmdPass').value = '123';
        await this.doCommanderLogin('commander', '123');
    },

    async submitCommanderLogin(e) {
        e.preventDefault();
        const username = document.getElementById('cmdUser').value.trim();
        const password = document.getElementById('cmdPass').value;
        await this.doCommanderLogin(username, password);
    },

    async doCommanderLogin(username, password) {
        const errEl = document.getElementById('cmdLoginError');
        try {
            const res = await fetch('/api/commander/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });
            if (res.status === 404 || res.status === 405) {
                errEl.textContent = 'Old server is still running—press Ctrl+C in your terminal and run run.bat (or uvicorn --reload) to restart.';
                errEl.classList.remove('hidden');
                return;
            }
            if (!res.ok) {
                errEl.textContent = 'Invalid username or password. Use commander / 123.';
                errEl.classList.remove('hidden');
                return;
            }
            this.commanderAuthed = true;
            sessionStorage.setItem('resq_cmd_authed', '1');
            this.updateCommanderAuthUI();
            this.setRole('commander');
            this.toast('Logged in as Commander.', 'success');
        } catch (err) {
            errEl.textContent = 'Server unreachable. Please ensure the backend is running.';
            errEl.classList.remove('hidden');
        }
    },

    logoutCommander() {
        this.commanderAuthed = false;
        sessionStorage.removeItem('resq_cmd_authed');
        this.updateCommanderAuthUI();
        this.setRole('field');
        this.toast('Commander logged out.', 'info');
    },

    setRole(role) {
        if (role === 'commander' && !this.commanderAuthed) {
            this.openCommanderLogin();
            return;
        }

        this.role = role;
        document.getElementById('roleModal').classList.add('hidden');

        const cmdTabs = document.getElementById('commanderTabs');
        const btnCmd = document.getElementById('btnRoleCommander');
        const btnFld = document.getElementById('btnRoleField');

        if (role === 'commander') {
            cmdTabs.classList.remove('hidden');
            btnCmd.classList.add('role-active');
            btnFld.classList.remove('role-active');
            this.switchTab(this.activeTab === 'field' ? 'overview' : this.activeTab);
        } else {
            cmdTabs.classList.add('hidden');
            btnFld.classList.add('role-active');
            btnCmd.classList.remove('role-active');
            this.showSection('view-field');
            this.initPickerMap();
        }
    },

    switchTab(tab) {
        this.activeTab = tab;
        document.querySelectorAll('.tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === tab);
        });
        this.showSection(tab === 'triage' ? 'view-triage' : 'view-overview');
        if (tab === 'overview' && this.map) {
            setTimeout(() => this.map.invalidateSize(), 80);
        }
    },

    showSection(id) {
        ['view-overview', 'view-triage', 'view-field'].forEach(v => {
            document.getElementById(v).classList.toggle('hidden', v !== id);
        });
    },

    async refresh() {
        const res = await fetch('/api/state');
        this.state = await res.json();

        const activeIncidents = this.state.incidents.filter(i => i.status === 'ACTIVE');
        if (!this.selectedIncidentId && activeIncidents.length > 0) {
            this.selectedIncidentId = activeIncidents[0].id;
        }
        if (!this.routedIncidentId && activeIncidents.length > 0) {
            this.routedIncidentId = activeIncidents[0].id;
        }
        this.currentRoutes = this.state.active_routes?.routes || [];

        this.renderOverview();
        this.renderTriage();
        this.renderFieldDriver();
    },

    renderOverview() {
        const s = this.state;
        const active = s.incidents.filter(i => i.status === 'ACTIVE');
        const affected = active.reduce((sum, i) => sum + i.affected_people, 0);
        const amb = s.inventory.ambulances;
        const activeHazards = s.hazards.filter(h => h.active);

        document.getElementById('kpiIncidents').textContent = active.length;
        document.getElementById('kpiAffected').textContent = affected.toLocaleString();
        document.getElementById('kpiAmbulances').textContent = `${amb.available} / ${amb.total}`;
        document.getElementById('kpiHazards').textContent = activeHazards.length;

        this.renderMap();
        this.renderRouteOptions();
        this.renderCommanderDirections();
        this.renderHazards();
        this.renderIncidentsTable();
        this.renderLogs();
    },

    _bearingDeg(p1, p2) {
        const dLon = (p2[1] - p1[1]) * Math.PI / 180;
        const lat1 = p1[0] * Math.PI / 180;
        const lat2 = p2[0] * Math.PI / 180;
        const y = Math.sin(dLon) * Math.cos(lat2);
        const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
        return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    },

    renderMap() {
        const s = this.state;
        if (!this.map) {
            this.map = L.map('map').setView([s.hub.lat, s.hub.lon], 9);
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '&copy; OpenStreetMap contributors',
                maxZoom: 19
            }).addTo(this.map);
        }

        this.mapLayers.forEach(l => this.map.removeLayer(l));
        this.mapLayers = [];
        if (this.vehicleTimer) clearInterval(this.vehicleTimer);
        if (this.vehicleMarker) this.map.removeLayer(this.vehicleMarker);

        // 1. START Marker (Guwahati Hub)
        const startIcon = L.divIcon({
            className: '',
            html: `
                <div class="flex items-center space-x-1 px-2 py-1 rounded-full bg-indigo-600 text-white border-2 border-white shadow-md whitespace-nowrap text-[10px] font-extrabold">
                    <i class="fas fa-play text-[8px]"></i>
                    <span>START</span>
                </div>
            `,
            iconSize: [70, 26],
            iconAnchor: [35, 13]
        });
        const hubM = L.marker([s.hub.lat, s.hub.lon], { icon: startIcon, zIndexOffset: 600 })
            .addTo(this.map)
            .bindPopup(`<strong>START: ${s.hub.name}</strong><br>Main Relief Dispatch Center`);
        this.mapLayers.push(hubM);

        // 2. Incident Markers (with distinct REACH flag on the routed target)
        const targetId = this.routedIncidentId || (s.incidents.find(i => i.status === 'ACTIVE')?.id);
        s.incidents.forEach(inc => {
            const isResolved = inc.status !== 'ACTIVE';
            const isTarget = inc.id === targetId && !isResolved;
            let html = '';
            if (isTarget) {
                html = `
                    <div class="flex items-center space-x-1 px-2.5 py-1 rounded-full bg-red-600 text-white border-2 border-white shadow-lg whitespace-nowrap text-[10px] font-extrabold animate-pulse">
                        <i class="fas fa-flag-checkered text-[10px]"></i>
                        <span>REACH: ${inc.code}</span>
                    </div>
                `;
            } else {
                const bg = isResolved ? 'bg-slate-400' : 'bg-amber-500';
                html = `<div class="px-2 py-1 rounded-full ${bg} text-white text-[10px] font-bold border border-white shadow whitespace-nowrap">${inc.code} (${inc.ai.severity_score})</div>`;
            }
            const icon = L.divIcon({
                className: '',
                html,
                iconSize: [90, 26],
                iconAnchor: [45, 13]
            });
            const m = L.marker([inc.lat, inc.lon], { icon, zIndexOffset: isTarget ? 600 : 300 })
                .addTo(this.map)
                .bindPopup(`<strong>${isTarget ? 'REACH DESTINATION: ' : ''}${inc.name}</strong><br>${inc.disaster_type} • ${inc.affected_people} affected<br>Severity: ${inc.ai.severity_score}/100`);
            this.mapLayers.push(m);
        });

        // 3. Hazard markers
        s.hazards.filter(h => h.active).forEach(h => {
            const hIcon = L.divIcon({
                className: '',
                html: `<div class="w-7 h-7 rounded-full bg-red-700 text-white border-2 border-white shadow flex items-center justify-center text-xs"><i class="fas fa-road-barrier"></i></div>`,
                iconSize: [28, 28],
                iconAnchor: [14, 14]
            });
            const hm = L.marker([h.lat, h.lon], { icon: hIcon })
                .addTo(this.map)
                .bindPopup(`<strong>Roadblock:</strong> ${h.name}<br>${h.hazard_type}`);
            this.mapLayers.push(hm);
        });

        // 4. Routes (Google Maps blue casing for recommended route)
        const bounds = [[s.hub.lat, s.hub.lon]];
        this.currentRoutes.forEach(r => {
            if (r.status === 'RECOMMENDED') {
                const casing = L.polyline(r.path, {
                    color: '#1557b0',
                    weight: 9,
                    opacity: 0.9
                }).addTo(this.map);
                const inner = L.polyline(r.path, {
                    color: '#1a73e8',
                    weight: 5,
                    opacity: 1
                }).addTo(this.map).bindPopup(`<strong>${r.name}</strong><br>${r.distance_km} km • ~${r.eta_min} min`);
                this.mapLayers.push(casing, inner);
            } else {
                const poly = L.polyline(r.path, {
                    color: r.is_blocked ? '#ef4444' : '#64748b',
                    weight: 4,
                    opacity: r.is_blocked ? 0.65 : 0.75,
                    dashArray: r.is_blocked ? '8, 8' : null
                }).addTo(this.map).bindPopup(`<strong>${r.name}</strong><br>${r.status} • ${r.distance_km} km • ${r.eta_min} min`);
                this.mapLayers.push(poly);
            }
            r.path.forEach(p => bounds.push(p));
        });

        // 5. Direction Arrows along Recommended Route (Start -> Reach)
        const best = this.currentRoutes.find(r => r.status === 'RECOMMENDED') || this.currentRoutes.find(r => !r.is_blocked);
        if (best && best.path.length > 3) {
            const arrowPositions = [0.16, 0.33, 0.5, 0.67, 0.84];
            arrowPositions.forEach(frac => {
                const idx = Math.min(best.path.length - 2, Math.max(0, Math.floor(best.path.length * frac)));
                const angle = this._bearingDeg(best.path[idx], best.path[idx + 1]);
                const arrowIcon = L.divIcon({
                    className: '',
                    html: `
                        <div class="route-arrow-badge" style="transform: rotate(${angle}deg);">
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="#1a73e8">
                                <path d="M12 2L4 20l8-4 8 4z"/>
                            </svg>
                        </div>
                    `,
                    iconSize: [22, 22],
                    iconAnchor: [11, 11]
                });
                const am = L.marker(best.path[idx], { icon: arrowIcon, interactive: false }).addTo(this.map);
                this.mapLayers.push(am);
            });
        }

        // Update Google Maps external link + top green navigation banner
        const targetObj = s.incidents.find(i => i.id === targetId);
        const gmapLink = document.getElementById('openGmapsLink');
        if (gmapLink && targetObj) {
            gmapLink.href = `https://www.google.com/maps/dir/?api=1&origin=${s.hub.lat},${s.hub.lon}&destination=${targetObj.lat},${targetObj.lon}&travelmode=driving`;
        }
        this.updateNavBanner(best, 0);

        if (bounds.length > 1 && !this.journeyActive) {
            this.map.fitBounds(bounds, { padding: [34, 34] });
        }

        // 6. Rotating Google Maps-style Navigation Puck along route
        if (best && best.path.length > 1) {
            let idx = 0;
            const makePuck = (angle) => L.divIcon({
                className: '',
                html: `
                    <div class="gmap-puck" style="transform: rotate(${angle}deg);">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="#ffffff">
                            <path d="M12 2L4 20l8-4 8 4z"/>
                        </svg>
                    </div>
                `,
                iconSize: [30, 30],
                iconAnchor: [15, 15]
            });

            const initAngle = this._bearingDeg(best.path[0], best.path[1]);
            this.vehicleMarker = L.marker(best.path[0], { icon: makePuck(initAngle), zIndexOffset: 700 }).addTo(this.map);

            const speedMs = this.journeyActive ? 160 : 280;
            this.vehicleTimer = setInterval(() => {
                idx = (idx + 1) % best.path.length;
                const nextIdx = Math.min(best.path.length - 1, idx + 1);
                const angle = idx < nextIdx ? this._bearingDeg(best.path[idx], best.path[nextIdx]) : initAngle;
                this.vehicleMarker.setLatLng(best.path[idx]);
                this.vehicleMarker.setIcon(makePuck(angle));
                if (this.journeyActive) {
                    this.map.panTo(best.path[idx], { animate: true, duration: 0.15 });
                    const frac = idx / Math.max(1, best.path.length - 1);
                    const stepIdx = Math.min((best.steps?.length || 1) - 1, Math.floor(frac * (best.steps?.length || 1)));
                    this.updateNavBanner(best, stepIdx, frac);
                }
            }, speedMs);
        }
    },

    _getTurnIcon(instruction = '') {
        const t = instruction.toLowerCase();
        if (t.includes('left')) return 'fa-arrow-turn-up fa-flip-horizontal';
        if (t.includes('right')) return 'fa-arrow-turn-up';
        if (t.includes('arrive') || t.includes('reach')) return 'fa-flag-checkered';
        return 'fa-arrow-up';
    },

    updateNavBanner(route, stepIdx = 0, progressFrac = 0) {
        const iconEl = document.getElementById('gmapTurnIcon');
        const stepDistEl = document.getElementById('gmapBannerStepDist');
        const instrEl = document.getElementById('gmapBannerInstruction');
        const etaEl = document.getElementById('gmapBannerEta');
        const totalEl = document.getElementById('gmapBannerTotalDist');
        if (!iconEl || !route) return;

        const steps = route.steps || [];
        const st = steps[stepIdx];
        const remDist = Math.max(0.1, route.distance_km * (1 - progressFrac)).toFixed(1);
        const remEta = Math.max(1, Math.round(route.eta_min * (1 - progressFrac)));

        if (st) {
            iconEl.innerHTML = `<i class="fas ${this._getTurnIcon(st.instruction)}"></i>`;
            stepDistEl.textContent = this.journeyActive
                ? `LIVE NAVIGATION • STEP ${stepIdx + 1} OF ${steps.length} (${st.distance_km} km)`
                : `NEXT TURN (${st.distance_km} km)`;
            instrEl.textContent = st.instruction;
        } else {
            iconEl.innerHTML = `<i class="fas fa-arrow-up"></i>`;
            stepDistEl.textContent = 'ROUTE READY';
            instrEl.textContent = route.name;
        }
        const hrs = Math.floor(remEta / 60);
        const mins = remEta % 60;
        etaEl.textContent = hrs > 0 ? `${hrs} hr ${mins} min` : `${mins} min`;
        totalEl.textContent = `${remDist} km left`;
    },

    toggleJourney() {
        this.journeyActive = !this.journeyActive;
        const btn = document.getElementById('btnJourneyToggle');
        if (this.journeyActive) {
            btn.className = 'px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold shadow-sm transition';
            btn.innerHTML = '<i class="fas fa-stop mr-1"></i> Stop Journey';
            const best = this.currentRoutes.find(r => r.status === 'RECOMMENDED') || this.currentRoutes[0];
            if (best && best.path && best.path.length) {
                this.map.setView(best.path[0], 12);
            }
            this.toast('Live journey started — follow the turn-by-turn banner.', 'success');
        } else {
            btn.className = 'px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm transition';
            btn.innerHTML = '<i class="fas fa-location-arrow mr-1"></i> Start Journey';
        }
        this.renderMap();
    },

    focusRouteStep(stepIdx) {
        const best = this.currentRoutes.find(r => r.status === 'RECOMMENDED') || this.currentRoutes[0];
        if (!best || !best.steps || !best.steps[stepIdx]) return;
        const st = best.steps[stepIdx];
        this.updateNavBanner(best, stepIdx, stepIdx / Math.max(1, best.steps.length));
        if (st.lat != null && st.lon != null && this.map) {
            this.map.setView([st.lat, st.lon], 13, { animate: true });
            L.popup()
                .setLatLng([st.lat, st.lon])
                .setContent(`<strong>Step ${stepIdx + 1}:</strong> ${st.instruction} (${st.distance_km} km)`)
                .openOn(this.map);
        }
    },

    renderCommanderDirections() {
        const box = document.getElementById('commanderDirectionsList');
        if (!box) return;
        const best = this.currentRoutes.find(r => r.status === 'RECOMMENDED') || this.currentRoutes[0];
        if (!best || !best.steps || !best.steps.length) {
            box.innerHTML = '<p class="text-slate-400">Select an active incident to view step-by-step directions.</p>';
            return;
        }
        const target = this.state.incidents.find(i => i.id === (this.routedIncidentId || this.state.incidents[0]?.id));
        box.innerHTML = `
            <div class="p-2 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-800 font-bold text-[11px]">
                START: ${this.state.hub.name}
            </div>
            ${best.steps.map((st, idx) => `
                <button type="button" onclick="App.focusRouteStep(${idx})"
                    class="w-full text-left p-2 rounded-lg bg-slate-50 hover:bg-blue-50 border border-slate-100 hover:border-blue-200 flex items-center justify-between gap-2 text-[11px] transition">
                    <span class="flex items-center gap-2 min-w-0">
                        <span class="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                            <i class="fas ${this._getTurnIcon(st.instruction)} text-[9px]"></i>
                        </span>
                        <span class="truncate"><strong>${idx + 1}.</strong> ${st.instruction}</span>
                    </span>
                    <span class="font-mono text-slate-400 shrink-0">${st.distance_km} km</span>
                </button>
            `).join('')}
            <div class="p-2 rounded-lg bg-red-50 border border-red-100 text-red-800 font-bold text-[11px]">
                REACH: ${target ? target.name : 'Destination Sector'} (~${best.eta_min} mins)
            </div>
        `;
    },

    renderRouteOptions() {
        const mode = this.state.active_routes?.mode || 'osrm_live';
        document.getElementById('routingModeBadge').textContent = mode === 'osrm_live' ? 'OSRM LIVE' : 'CORRIDOR FALLBACK';

        const box = document.getElementById('routeOptionsList');
        if (!this.currentRoutes.length) {
            box.innerHTML = '<p class="text-slate-400">No active incidents to route.</p>';
            return;
        }
        box.innerHTML = this.currentRoutes.map(r => `
            <div class="p-3 rounded-xl border ${r.is_blocked ? 'border-red-200 bg-red-50/50' : (r.status === 'RECOMMENDED' ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/40')}">
                <div class="flex items-center justify-between font-bold">
                    <span>${r.name}</span>
                    <span class="text-[10px] font-mono">${r.status}</span>
                </div>
                <div class="text-[11px] text-slate-600 mt-1">${r.distance_km} km • ~${r.eta_min} mins</div>
                ${r.blocking_hazards?.length ? `<div class="text-[11px] text-red-700 font-semibold mt-1">Blocked by: ${r.blocking_hazards.join(', ')}</div>` : ''}
            </div>
        `).join('');
    },

    renderHazards() {
        const box = document.getElementById('hazardsList');
        const active = this.state.hazards.filter(h => h.active);
        if (!active.length) {
            box.innerHTML = '<p class="text-slate-400">All corridors clear.</p>';
            return;
        }
        box.innerHTML = active.map(h => `
            <div class="p-2.5 rounded-xl border border-red-200 bg-red-50/40 flex items-center justify-between gap-2">
                <div>
                    <div class="font-bold text-slate-800">${h.name}</div>
                    <div class="text-[10px] text-red-600">${h.hazard_type}</div>
                </div>
                <button onclick="App.clearHazard(${h.id})" class="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-bold">
                    Clear
                </button>
            </div>
        `).join('');
    },

    renderIncidentsTable() {
        const body = document.getElementById('incidentsTableBody');
        body.innerHTML = this.state.incidents.map(inc => {
            const active = inc.status === 'ACTIVE';
            const badge = inc.ai.severity_score >= 80 ? 'bg-red-50 text-red-700' : (inc.ai.severity_score >= 62 ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700');
            return `
                <tr class="${active ? '' : 'opacity-50'}">
                    <td class="py-3 px-4 font-bold">${inc.code} • ${inc.name}</td>
                    <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${badge}">${inc.ai.severity_score}/100</span></td>
                    <td class="py-3 px-4 text-slate-600">${inc.disaster_type} (${inc.road_status})</td>
                    <td class="py-3 px-4 font-mono">${inc.affected_people}</td>
                    <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        ${active ? `
                            <button onclick="App.routeToIncident(${inc.id}, '${inc.name.replace(/'/g, "\\'")}')" class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100">Route</button>
                            <button onclick="App.dispatchIncident(${inc.id})" class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700">Dispatch</button>
                            <button onclick="App.resolveIncident(${inc.id})" class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold hover:bg-slate-200">Resolve</button>
                        ` : '<span class="text-[11px] font-bold text-emerald-700">RESOLVED</span>'}
                    </td>
                </tr>
            `;
        }).join('');
    },

    renderLogs() {
        const box = document.getElementById('logsFeed');
        box.innerHTML = this.state.logs.map(l => `
            <div class="pb-2 border-b border-slate-100">
                <span class="font-mono text-[10px] text-slate-400">[${l.timestamp}]</span>
                <span class="text-slate-700 ml-1">${l.message}</span>
            </div>
        `).join('');
    },

    renderTriage() {
        const dsBox = document.getElementById('datasetProvenanceBox');
        const ds = this.state.dataset_info;
        if (dsBox && ds) {
            dsBox.innerHTML = `
                <div>
                    <span class="font-bold text-slate-800"><i class="fas fa-database text-indigo-600 mr-1"></i>${ds.dataset_name}</span>
                    <span class="text-slate-500 ml-1">• ${ds.source}</span>
                </div>
                <div class="font-mono text-[10px] font-semibold text-indigo-700">
                    ${ds.total_events.toLocaleString()} Events • ${ds.assam_events} Assam • ${ds.districts_count} Districts • R² ${ds.r2_score}
                </div>
            `;
        }

        const active = this.state.incidents.filter(i => i.status === 'ACTIVE');
        const sel = document.getElementById('triageIncidentSelect');
        sel.innerHTML = active.map(i => `<option value="${i.id}">${i.code} — ${i.name} (${i.ai.severity_score}/100)</option>`).join('');
        if (active.length) {
            if (!active.some(i => i.id == this.selectedIncidentId)) {
                this.selectedIncidentId = active[0].id;
            }
            sel.value = this.selectedIncidentId;
        }
        this.renderTriageDetail();
        this.renderAllocations();
        this.renderInventoryForm();
    },

    renderTriageDetail() {
        const id = parseInt(document.getElementById('triageIncidentSelect').value);
        const inc = this.state.incidents.find(i => i.id === id);
        if (!inc) return;
        this.selectedIncidentId = id;

        const score = inc.ai.severity_score;
        const r = 40;
        const c = 2 * Math.PI * r;
        const offset = c - (score / 100) * c;
        const stroke = score >= 80 ? '#dc2626' : (score >= 62 ? '#d97706' : '#2563eb');

        document.getElementById('aiGaugeBox').innerHTML = `
            <div class="relative w-28 h-28 flex items-center justify-center">
                <svg class="w-full h-full -rotate-90" viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r="${r}" stroke="#f1f5f9" stroke-width="9" fill="none"></circle>
                    <circle cx="50" cy="50" r="${r}" stroke="${stroke}" stroke-width="9" fill="none"
                        stroke-dasharray="${c}" stroke-dashoffset="${offset}" stroke-linecap="round"></circle>
                </svg>
                <div class="absolute text-center">
                    <div class="text-2xl font-extrabold font-mono">${score}</div>
                    <div class="text-[9px] text-slate-400 font-bold">/ 100</div>
                </div>
            </div>
        `;

        document.getElementById('aiSectorTitle').textContent = `${inc.code} • ${inc.name}`;
        document.getElementById('aiExplainText').textContent = inc.ai.explanation;
        const pill = document.getElementById('aiTierPill');
        pill.textContent = inc.ai.priority_tier;
        pill.className = `px-2.5 py-0.5 rounded-full text-[10px] font-bold ${score >= 80 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`;

        const f = inc.ai.features;
        const w = inc.ai.model_weights;
        const bars = [
            { label: 'Medical Urgency', val: f.medical_urgency, wt: w.medical_urgency, color: 'bg-red-500' },
            { label: 'Disaster Hazard Intensity', val: f.hazard_intensity, wt: w.hazard_intensity, color: 'bg-indigo-500' },
            { label: 'Population Impact', val: f.population_impact, wt: w.population_impact, color: 'bg-amber-500' },
            { label: 'Road Damage Severity', val: f.road_damage, wt: w.road_damage, color: 'bg-cyan-600' },
        ];
        document.getElementById('aiBarsBox').innerHTML = bars.map(b => `
            <div>
                <div class="flex justify-between font-semibold mb-1">
                    <span>${b.label} <span class="text-slate-400 font-normal">(RF weight: ${b.wt}%)</span></span>
                    <span class="font-mono">${b.val}%</span>
                </div>
                <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div class="${b.color} h-full rounded-full" style="width: ${b.val}%"></div>
                </div>
            </div>
        `).join('');
    },

    renderAllocations() {
        const box = document.getElementById('allocationsGrid');
        if (!this.state.allocations.length) {
            box.innerHTML = '<p class="text-xs text-slate-400">No active incidents needing allocation.</p>';
            return;
        }
        box.innerHTML = this.state.allocations.map(a => `
            <div class="card p-5 space-y-3">
                <div class="flex items-center justify-between pb-2.5 border-b border-slate-100">
                    <div>
                        <span class="text-[10px] font-bold uppercase text-indigo-600">Priority #${a.rank} • ${a.priority_tier}</span>
                        <h4 class="text-sm font-extrabold">${a.code} — ${a.name}</h4>
                    </div>
                    <span class="font-mono font-extrabold text-lg text-red-600">${a.severity_score}</span>
                </div>
                <div class="grid grid-cols-2 gap-2 text-xs">
                    <div class="p-2 rounded-lg bg-slate-50">Ambulances: <strong class="font-mono">${a.allocated.ambulances}/${a.allocated.requested_ambulances}</strong></div>
                    <div class="p-2 rounded-lg bg-slate-50">Food Packs: <strong class="font-mono">${a.allocated.food_packs}</strong></div>
                    <div class="p-2 rounded-lg bg-slate-50">Medicines: <strong class="font-mono">${a.allocated.medicines}</strong></div>
                    <div class="p-2 rounded-lg bg-slate-50">Water: <strong class="font-mono">${a.allocated.water_liters} L</strong></div>
                </div>
                <div class="text-xs">
                    <span class="font-bold text-slate-600">Vehicles:</span>
                    <span class="text-slate-800">${a.vehicles.length ? a.vehicles.join(', ') : 'None available'}</span>
                </div>
                ${a.contingency_plan ? `<div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-medium"><i class="fas fa-circle-info mr-1"></i> ${a.contingency_plan}</div>` : ''}
                <button onclick="App.dispatchIncident(${a.incident_id})" class="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition">
                    Dispatch Allocated Fleet
                </button>
            </div>
        `).join('');
    },

    renderInventoryForm() {
        const inv = this.state.inventory;
        const grid = document.getElementById('inventoryInputsGrid');
        grid.innerHTML = Object.values(inv).map(item => `
            <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <label class="block font-bold text-slate-700">${item.label}</label>
                <input type="number" min="0" data-inv-key="${item.item_key}" value="${item.total}" class="input-field font-mono bg-white" />
                <div class="text-[10px] text-slate-500">Available: <strong class="font-mono">${item.available}</strong> ${item.unit}</div>
            </div>
        `).join('');
    },

    renderFieldDriver() {
        const best = this.currentRoutes.find(r => r.status === 'RECOMMENDED') || this.currentRoutes[0];
        const header = document.getElementById('driverRouteHeader');
        const stepsBox = document.getElementById('driverStepsBox');

        if (best) {
            header.textContent = `${best.name} • ${best.distance_km} km • ETA ~${best.eta_min} mins`;
            stepsBox.innerHTML = (best.steps || []).map((st, idx) => `
                <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <span><strong class="text-indigo-600 mr-1">${idx + 1}.</strong> ${st.instruction}</span>
                    <span class="font-mono text-slate-500 shrink-0">${st.distance_km} km</span>
                </div>
            `).join('') || '<p class="text-slate-400">Follow recommended highway corridor.</p>';
        } else {
            header.textContent = 'No active route assigned.';
            stepsBox.innerHTML = '';
        }

        const sel = document.getElementById('realEventSelect');
        const events = this.state.assam_events || [];
        if (sel && events.length && sel.options.length <= 1) {
            sel.innerHTML = '<option value="">Load Real Assam Event (IFI v3.0)...</option>' + events.map(ev => `
                <option value="${ev.uei}">${ev.date} • ${ev.district} (${ev.fatalities} fat, ${ev.duration_days}d)</option>
            `).join('');
        }

        const dBox = document.getElementById('dispatchesList');
        dBox.innerHTML = this.state.dispatches.map(d => `
            <div class="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                <div>
                    <div class="font-bold text-slate-800">${d.incident_name}</div>
                    <div class="text-[11px] text-slate-500">${d.vehicle_summary} • ${d.route_name}</div>
                </div>
                ${d.status === 'EN_ROUTE'
                    ? `<button onclick="App.completeDispatch(${d.id})" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shrink-0">Confirm Delivery</button>`
                    : `<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px]">DELIVERED</span>`}
            </div>
        `).join('');
    },

    bindForms() {
        document.getElementById('incidentForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const payload = {
                name: document.getElementById('fName').value.trim(),
                lat: parseFloat(document.getElementById('fLat').value),
                lon: parseFloat(document.getElementById('fLon').value),
                disaster_type: document.getElementById('fDisaster').value,
                road_status: document.getElementById('fRoad').value,
                affected_people: parseInt(document.getElementById('fPeople').value),
                medical_urgency: parseInt(document.getElementById('fUrgency').value)
            };
            const res = await fetch('/api/incidents', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            const est = data.estimated_needs || {};
            this.toast(`Reported ${data.code}! AI Score: ${data.ai.severity_score}/100 • Auto-assigned ${est.ambulances ?? 1} amb, ${est.food_packs ?? 0} food`, 'success');
            document.getElementById('fName').value = '';
            document.getElementById('geocodeResults').classList.add('hidden');
            await this.refresh();
        });

        document.getElementById('inventoryForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const updates = {};
            document.querySelectorAll('[data-inv-key]').forEach(inp => {
                updates[inp.dataset.invKey] = parseInt(inp.value) || 0;
            });
            await fetch('/api/inventory', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(updates)
            });
            this.toast('Hub inventory saved and allocations updated.', 'success');
            await this.refresh();
        });
    },

    async routeToIncident(id, name) {
        this.routedIncidentId = id;
        const res = await fetch(`/api/route/${id}`);
        const data = await res.json();
        this.currentRoutes = data.routes || [];
        document.getElementById('mapSubtitle').textContent = `Showing Start → Reach route to ${name}`;
        this.renderMap();
        this.renderRouteOptions();
        this.renderCommanderDirections();
        this.toast(`Loaded live routes to ${name}`, 'info');
    },

    async dispatchIncident(incidentId) {
        const best = this.currentRoutes.find(r => r.status === 'RECOMMENDED') || this.currentRoutes[0] || {
            name: 'Primary Corridor',
            distance_km: 45,
            eta_min: 60
        };
        const res = await fetch('/api/dispatches', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                incident_id: incidentId,
                route_name: best.name,
                distance_km: best.distance_km,
                eta_min: best.eta_min
            })
        });
        if (res.ok) {
            this.toast('Fleet dispatched and hub inventory updated.', 'success');
            await this.refresh();
        }
    },

    async resolveIncident(id) {
        await fetch(`/api/incidents/${id}/resolve`, { method: 'POST' });
        this.toast('Incident marked resolved.', 'info');
        await this.refresh();
    },

    async clearHazard(id) {
        await fetch(`/api/hazards/${id}/clear`, { method: 'POST' });
        this.toast('Roadblock cleared; corridors reopened.', 'success');
        await this.refresh();
    },

    async completeDispatch(id) {
        await fetch(`/api/dispatches/${id}/complete`, { method: 'POST' });
        this.toast('Delivery confirmed! Vehicles returned to Hub pool.', 'success');
        await this.refresh();
    },

    async resetDemo() {
        await fetch('/api/reset', { method: 'POST' });
        this.selectedIncidentId = null;
        this.routedIncidentId = null;
        this.toast('Database reset to real Assam IFI v3.0 baseline.', 'info');
        await this.refresh();
    },

    initPickerMap() {
        const lat = parseFloat(document.getElementById('fLat').value) || 26.3229;
        const lon = parseFloat(document.getElementById('fLon').value) || 91.0063;
        if (!this.pickerMap) {
            this.pickerMap = L.map('pickerMap').setView([lat, lon], 8);
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '&copy; OpenStreetMap contributors',
                maxZoom: 19
            }).addTo(this.pickerMap);
            this.pickerMarker = L.marker([lat, lon]).addTo(this.pickerMap);
            this.pickerMap.on('click', async (e) => {
                const cLat = parseFloat(e.latlng.lat.toFixed(4));
                const cLon = parseFloat(e.latlng.lng.toFixed(4));
                this.setPickedLocation(cLat, cLon, 'Pinned Spot');
                await this.reverseLookupPlace(cLat, cLon);
            });
            const fName = document.getElementById('fName');
            if (fName) {
                fName.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        this.searchPlace();
                    }
                });
            }
        }
        setTimeout(() => this.pickerMap.invalidateSize(), 100);
        setTimeout(() => this.pickerMap.invalidateSize(), 350);
    },

    async reverseLookupPlace(lat, lon) {
        try {
            const res = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`);
            if (res.ok) {
                const data = await res.json();
                if (data.name) {
                    document.getElementById('fName').value = data.name;
                    this.setPickedLocation(lat, lon, data.name);
                }
            }
        } catch (e) {}
    },

    setPickedLocation(lat, lon, label) {
        document.getElementById('fLat').value = lat;
        document.getElementById('fLon').value = lon;
        if (label && !document.getElementById('fName').value.trim()) {
            document.getElementById('fName').value = label;
        }
        document.getElementById('pickedLocationLabel').innerHTML =
            `<i class="fas fa-map-pin mr-1"></i> Pinned: ${label} (${lat}, ${lon})`;
        if (this.pickerMap && this.pickerMarker) {
            this.pickerMarker.setLatLng([lat, lon]);
            this.pickerMap.setView([lat, lon], 10);
        }
    },

    async searchPlace() {
        const q = document.getElementById('fName').value.trim();
        const box = document.getElementById('geocodeResults');
        if (q.length < 2) {
            this.toast('Type a town or area name first (e.g. Barpeta, Jorhat).', 'info');
            return;
        }
        let results = [];
        try {
            const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
            if (res.ok) {
                const data = await res.json();
                results = data.results || [];
            }
        } catch (e) {}

        if (!results.length) {
            const builtIn = [
                { display_name: 'Guwahati, Assam', lat: 26.1445, lon: 91.7362 },
                { display_name: 'Barpeta, Assam', lat: 26.3229, lon: 91.0063 },
                { display_name: 'Morigaon, Assam', lat: 26.2528, lon: 92.3414 },
                { display_name: 'Nagaon, Assam', lat: 26.3464, lon: 92.6840 },
                { display_name: 'Jorhat, Assam', lat: 26.7509, lon: 94.2037 },
                { display_name: 'Tezpur, Assam', lat: 26.6528, lon: 92.7926 },
                { display_name: 'Silchar, Assam', lat: 24.8333, lon: 92.7789 },
                { display_name: 'Dibrugarh, Assam', lat: 27.4728, lon: 94.9120 },
                { display_name: 'Majuli, Assam', lat: 26.9500, lon: 94.1667 },
            ];
            results = builtIn.filter(p => p.display_name.toLowerCase().includes(q.toLowerCase()));
        }

        if (!results.length) {
            this.toast('Place not found—use a Quick Pick button or click directly on the map.', 'info');
            box.classList.add('hidden');
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = results.map(r => `
            <button type="button" onclick="App.selectSearchPlace(${r.lat}, ${r.lon}, '${r.display_name.split(',')[0].replace(/'/g, "\\'")}')"
                class="w-full text-left px-3 py-2 hover:bg-indigo-50 text-[11px] font-medium text-slate-700 block">
                <i class="fas fa-location-dot text-indigo-600 mr-1.5"></i>${r.display_name}
            </button>
        `).join('');
    },

    selectSearchPlace(lat, lon, shortName) {
        document.getElementById('fName').value = shortName;
        document.getElementById('geocodeResults').classList.add('hidden');
        this.setPickedLocation(lat, lon, shortName);
        this.toast(`Location pinned to ${shortName}.`, 'success');
    },

    useMyGPS() {
        if (!('geolocation' in navigator)) {
            this.toast('GPS not supported in this browser—tap the map or pick a town.', 'info');
            return;
        }
        this.toast('Getting live nearby location...', 'info');
        const onSuccess = async (pos) => {
            const lat = parseFloat(pos.coords.latitude.toFixed(4));
            const lon = parseFloat(pos.coords.longitude.toFixed(4));
            this.setPickedLocation(lat, lon, 'Live Location');
            await this.reverseLookupPlace(lat, lon);
            this.toast('Live location pinned!', 'success');
        };
        navigator.geolocation.getCurrentPosition(
            onSuccess,
            () => {
                // Retry with network/low-accuracy location before reporting unavailable
                navigator.geolocation.getCurrentPosition(
                    onSuccess,
                    (err) => {
                        const msg = err.code === 1
                            ? 'Location permission blocked—allow Location in browser/Windows settings or tap the map.'
                            : 'Live GPS unavailable on this PC (enable Windows Location or tap the map).';
                        this.toast(msg, 'danger');
                    },
                    { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
                );
            },
            { enableHighAccuracy: true, timeout: 6000, maximumAge: 10000 }
        );
    },

    updateAutoEstimatePreview() {
        const people = Math.max(1, parseInt(document.getElementById('fPeople')?.value) || 1);
        const urgency = Math.max(1, Math.min(10, parseInt(document.getElementById('fUrgency')?.value) || 5));
        const food = Math.max(25, people);
        const water = Math.max(100, people * 3);
        const meds = Math.max(15, Math.round(people * (0.15 + urgency * 0.05)));
        let amb = 0;
        if (urgency >= 8) amb = Math.min(4, Math.max(2, Math.ceil(people / 300)));
        else if (urgency >= 5) amb = Math.min(3, Math.max(1, Math.ceil(people / 400)));
        else amb = people >= 150 ? 1 : 0;

        const box = document.getElementById('autoEstimateBox');
        if (box) {
            box.textContent = `${amb} Ambulance(s) • ${food.toLocaleString()} Food Packs • ${meds.toLocaleString()} Med Kits • ${water.toLocaleString()} L Water`;
        }
    },

    loadRealAssamEvent(uei) {
        if (!uei) return;
        const ev = (this.state?.assam_events || []).find(e => e.uei === uei);
        if (!ev) return;
        const label = `${ev.district} (${ev.uei})`;
        document.getElementById('fName').value = label;
        this.setPickedLocation(ev.lat, ev.lon, label);
        document.getElementById('fDisaster').value = ev.disaster_type || 'Flood';
        document.getElementById('fRoad').value = ev.road_status || 'Partially Blocked';
        document.getElementById('fPeople').value = String(ev.affected_people);
        document.getElementById('fUrgency').value = String(ev.medical_urgency);
        this.updateAutoEstimatePreview();
        this.toast(`Loaded real record ${ev.uei} (${ev.date}): ${ev.damage_summary}`, 'info');
    },

    toast(msg, type = 'info') {
        const root = document.getElementById('toastRoot');
        const el = document.createElement('div');
        const bg = type === 'danger' ? 'bg-red-600' : (type === 'success' ? 'bg-emerald-600' : 'bg-slate-900');
        el.className = `${bg} text-white px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold`;
        el.textContent = msg;
        root.appendChild(el);
        setTimeout(() => el.remove(), 3500);
    }
};

window.App = App;
window.addEventListener('DOMContentLoaded', () => App.init());
