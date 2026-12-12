/* ============================================================
   FIREBASE AUTH + CLOUD PROGRESS
   Bản ổn định cho GitHub Pages / static hosting.
   ============================================================ */
(function () {
    const config = window.FIREBASE_CONFIG || {};
    const isConfigured = !!(
        config.apiKey && !String(config.apiKey).startsWith('YOUR_') &&
        config.authDomain && !String(config.authDomain).startsWith('YOUR_') &&
        config.projectId && !String(config.projectId).startsWith('YOUR_') &&
        config.appId && !String(config.appId).startsWith('YOUR_')
    );

    let auth = null;
    let db = null;
    let currentUser = null;
    let progressCache = {};
    let progressLoaded = false;
    let authStateKnown = false;
    let resolveReady;

    // Promise chỉ hoàn tất sau khi Firebase đã báo trạng thái đăng nhập lần đầu.
    window.ghAuthReady = new Promise(resolve => { resolveReady = resolve; });
    window.ghAuthReadyResolve = function (user) {
        if (authStateKnown) return;
        authStateKnown = true;
        resolveReady(user || null);
    };

    function configError() {
        return new Error('Chưa cấu hình Firebase. Hãy kiểm tra firebase-config.js.');
    }

    async function loadProgress(user) {
        if (!user || !db) {
            progressCache = {};
            progressLoaded = false;
            return {};
        }
        try {
            const ref = db.collection('users').doc(user.uid);
            const snap = await ref.get();
            const data = snap.exists ? (snap.data() || {}) : {};
            progressCache = (data.progress && typeof data.progress === 'object') ? data.progress : {};
            progressLoaded = true;
            window.dispatchEvent(new CustomEvent('gh-progress-loaded', { detail: { progress: progressCache } }));
            return progressCache;
        } catch (error) {
            console.error('Không thể tải tiến trình online:', error);
            progressCache = {};
            progressLoaded = false;
            throw error;
        }
    }

    function getLegacyProgressForUser(user) {
        try {
            const rawAll = localStorage.getItem('gh_hsk_progress_v1');
            const all = rawAll ? JSON.parse(rawAll) : {};
            const rawSession = localStorage.getItem('gh_hsk_session_v1') || sessionStorage.getItem('gh_hsk_session_v1');
            const session = rawSession ? JSON.parse(rawSession) : null;
            const keys = [];
            if (user.email) keys.push(user.email.toLowerCase());
            if (user.displayName) keys.push(user.displayName);
            if (session?.email) keys.push(session.email.toLowerCase());
            if (session?.username) keys.push(session.username);
            for (const key of keys) {
                if (key && all[key] && typeof all[key] === 'object') return all[key];
            }
            for (const [key, value] of Object.entries(all)) {
                if (user.email && key.toLowerCase() === user.email.toLowerCase()) return value;
                if (user.displayName && key.toLowerCase() === String(user.displayName).toLowerCase()) return value;
            }
        } catch (error) {
            console.warn('Không đọc được tiến trình cũ:', error);
        }
        return null;
    }

    async function migrateLegacyProgress(user) {
        if (!user || !db || !progressLoaded || Object.keys(progressCache).length) return false;
        const legacy = getLegacyProgressForUser(user);
        if (!legacy || typeof legacy !== 'object' || !Object.keys(legacy).length) return false;
        try {
            const merged = { ...legacy, migratedFromLocalStorage: true, migratedAt: new Date().toISOString() };
            await db.collection('users').doc(user.uid).set({
                progress: merged,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            progressCache = merged;
        } catch (error) {
            console.warn('Không thể chuyển tiến trình cũ lên Firebase:', error);
        }

        // Migrate local learningEngine XP & level if present and higher
        try {
            const rawEngine = localStorage.getItem('gh_learning_engine_v1');
            const localEngine = rawEngine ? JSON.parse(rawEngine) : null;
            if (localEngine && typeof localEngine === 'object') {
                const cloudXp = Number(progressCache?.learningEngine?.xp) || 0;
                const localXp = Number(localEngine.xp) || 0;
                if (localXp > cloudXp) {
                    await saveProgress({ learningEngine: localEngine });
                }
            }
        } catch (e) {
            console.warn('Không thể migrate learningEngine:', e);
        }
        return true;
    }

    async function saveProgress(patch) {
        if (!currentUser || !db || !patch || typeof patch !== 'object') return false;

        // Bảo vệ tiến trình: Không bao giờ cho phép lưu đè XP hoặc Level thấp hơn
        if (patch.learningEngine && progressCache?.learningEngine) {
            const curXp = Number(progressCache.learningEngine.xp) || 0;
            const newXp = Number(patch.learningEngine.xp) || 0;
            if (newXp < curXp) {
                patch.learningEngine.xp = curXp;
                patch.learningEngine.level = Math.max(progressCache.learningEngine.level || 1, patch.learningEngine.level || 1);
                patch.learningEngine.highestLevel = Math.max(progressCache.learningEngine.highestLevel || 1, patch.learningEngine.highestLevel || 1);
            }
        }

        const next = { ...progressCache, ...patch, updatedAt: new Date().toISOString() };
        progressCache = next;
        // Only the streak module may write `streak`. Other writers omit it so a stale
        // cached streak on this device never overwrites a newer one from another device
        // (set+merge keeps the existing progress.streak when the key is absent).
        const payload = { ...next };
        if (!Object.prototype.hasOwnProperty.call(patch, 'streak')) delete payload.streak;
        try {
            await db.collection('users').doc(currentUser.uid).set({
                progress: payload,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            return true;
        } catch (error) {
            console.error('Không thể lưu tiến trình online:', error);
            return false;
        }
    }

    async function deleteProgress() {
        if (!currentUser || !db) return false;
        try {
            await db.collection('users').doc(currentUser.uid).set({
                progress: {},
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            progressCache = {};
            return true;
        } catch (error) {
            console.error('Không thể xóa tiến trình online:', error);
            return false;
        }
    }

    async function saveFavorite(wordId, data = {}) {
        if (!currentUser || !db) return false;
        const id = String(wordId || '').trim();
        if (!id) return false;
        await db.collection('users').doc(currentUser.uid).collection('favorites').doc(id).set({
            wordId: id, ...data, updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        return true;
    }

    async function removeFavorite(wordId) {
        if (!currentUser || !db) return false;
        const id = String(wordId || '').trim();
        if (!id) return false;
        await db.collection('users').doc(currentUser.uid).collection('favorites').doc(id).delete();
        return true;
    }

    async function saveNote(wordId, note) {
        if (!currentUser || !db) return false;
        const id = String(wordId || '').trim();
        if (!id) return false;
        await db.collection('users').doc(currentUser.uid).collection('notes').doc(id).set({
            wordId: id, note: String(note || ''), updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        return true;
    }

    async function createProfile(user, username) {
        if (!db || !user) return;
        await db.collection('users').doc(user.uid).set({
            uid: user.uid,
            email: user.email || '',
            username: username || user.displayName || '',
            displayName: username || user.displayName || '',
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    }

    async function getProfile(user = currentUser) {
        if (!db || !user) return null;
        const snap = await db.collection('users').doc(user.uid).get();
        return snap.exists ? snap.data() : null;
    }

    async function register(email, password, username) {
        if (!auth || !isConfigured) throw configError();
        try { await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL); } catch (e) { console.warn('Không đặt được persistence:', e); }

        const cleanEmail = email.trim().toLowerCase();
        const cleanUsername = (username || '').trim();
        const credential = await auth.createUserWithEmailAndPassword(cleanEmail, password);
        if (cleanUsername) {
            try { await credential.user.updateProfile({ displayName: cleanUsername }); }
            catch (e) { console.warn('Không cập nhật được displayName:', e); }
        }
        // Tạo profile Firestore
        try {
            await createProfile(credential.user, cleanUsername);
        } catch (profileError) {
            console.warn('Không tạo được profile Firestore, nhưng tài khoản Auth đã tạo:', profileError);
        }

        // Giữ phiên đăng nhập ngay sau khi đăng ký để vào thẳng ứng dụng
        currentUser = credential.user;
        window.ghCurrentUser = currentUser;
        try {
            localStorage.setItem('gh_pwa_login_marker_v2', String(Date.now()));
            localStorage.setItem('gh_new_registration', '1');
            localStorage.setItem('gh_last_user_email', cleanEmail);
            if (cleanUsername) {
                localStorage.setItem('gh_email_for_' + cleanUsername.toLowerCase(), cleanEmail);
            }
        } catch (e) {}

        return credential.user;
    }

    async function login(emailOrUsername, password) {
        if (!auth || !isConfigured) throw configError();
        // Luôn dùng persistence LOCAL để phiên đăng nhập còn sau khi đổi trang/mở lại web.
        try { await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL); } catch (e) { console.warn('Không đặt được persistence:', e); }

        let cleanInput = String(emailOrUsername || '').trim();
        let email = cleanInput.toLowerCase();

        // Nếu người dùng nhập username (không có @), thử tìm email tương ứng đã lưu
        if (!email.includes('@')) {
            const mappedEmail = localStorage.getItem('gh_email_for_' + email);
            const lastEmail = localStorage.getItem('gh_last_user_email');
            if (mappedEmail) {
                email = mappedEmail;
            } else if (lastEmail) {
                email = lastEmail;
            } else {
                throw { code: 'auth/invalid-email', message: 'Vui lòng nhập địa chỉ Email bạn đã đăng ký để đăng nhập.' };
            }
        }

        const credential = await auth.signInWithEmailAndPassword(email, password);
        currentUser = credential.user;
        window.ghCurrentUser = currentUser;
        try {
            localStorage.setItem('gh_pwa_login_marker_v2', String(Date.now()));
            localStorage.setItem('gh_last_user_email', email);
            if (currentUser.displayName) {
                localStorage.setItem('gh_email_for_' + currentUser.displayName.toLowerCase(), email);
            }
        } catch (e) {}
        return credential.user;
    }

    async function logout() {
        if (!auth) return;
        await auth.signOut();
        try { localStorage.removeItem('gh_pwa_login_marker_v2'); } catch (e) {}
    }

    async function bootstrap() {
        window.ghFirebaseConfigured = false;
        if (!isConfigured) {
            console.error('Firebase config chưa đầy đủ.');
            window.ghAuthReadyResolve(null);
            return;
        }
        if (!window.firebase) {
            console.error('Firebase SDK chưa được tải.');
            window.ghAuthReadyResolve(null);
            return;
        }
        try {
            if (!firebase.apps.length) firebase.initializeApp(config);
            auth = firebase.auth();
            db = firebase.firestore();
            window.ghFirebaseConfigured = true;

            // Đảm bảo persistence trước khi đăng ký listener.
            try { await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL); } catch (e) { console.warn('Firebase persistence:', e); }

            auth.onAuthStateChanged(async (user) => {
                currentUser = user || null;
                window.ghCurrentUser = currentUser;

                if (currentUser) {
                    try {
                        // Tải profile Firestore trước để lấy avatar đã lưu trên thiết bị khác
                        const prof = await getProfile(currentUser);
                        if (prof) {
                            window.ghUserProfile = prof;
                            const av = prof.photoURL || prof.avatarUrl;
                            if (av) {
                                try {
                                    localStorage.setItem('gh_avatar_' + currentUser.uid, av);
                                    localStorage.setItem('gh_current_avatar', av);
                                } catch(e) {}
                            }
                        }
                        await loadProgress(currentUser);
                        await migrateLegacyProgress(currentUser);
                    } catch (error) {
                        console.warn('Khởi tạo tiến trình online thất bại:', error);
                    }
                    watchRemoteStreak(currentUser);
                } else {
                    progressCache = {};
                    progressLoaded = false;
                    watchRemoteStreak(null);
                }

                // Phát sự kiện SAU KHI đã tải xong dữ liệu tiến trình từ Firestore
                window.dispatchEvent(new CustomEvent('gh-auth-ready', { detail: { user: currentUser } }));
                window.dispatchEvent(new CustomEvent('gh-progress-loaded', { detail: { progress: progressCache } }));
                window.ghAuthReadyResolve(currentUser);
            }, (error) => {
                console.error('Firebase auth state error:', error);
                window.ghAuthReadyResolve(null);
            });
        } catch (error) {
            console.error('Firebase khởi tạo thất bại:', error);
            window.ghFirebaseConfigured = false;
            window.ghAuthReadyResolve(null);
        }
    }

    // Live cross-device streak sync: when another device writes progress.streak,
    // update the cache here and let streak.js merge it.
    let unsubscribeStreak = null;
    function watchRemoteStreak(user) {
        if (unsubscribeStreak) { try { unsubscribeStreak(); } catch (e) {} unsubscribeStreak = null; }
        if (!user || !db) return;
        let lastSeen = JSON.stringify(progressCache?.streak || null);
        unsubscribeStreak = db.collection('users').doc(user.uid).onSnapshot(snap => {
            if (snap.metadata?.hasPendingWrites) return;
            const remote = snap.data()?.progress?.streak;
            if (!remote || typeof remote !== 'object') return;
            const sig = JSON.stringify(remote);
            if (sig === lastSeen) return;
            lastSeen = sig;
            progressCache = { ...progressCache, streak: remote };
            window.dispatchEvent(new CustomEvent('gh-streak-remote', { detail: { streak: remote } }));
        }, err => console.warn('Streak listener:', err));
    }

    async function sendPasswordReset(email) {
        if (!auth || !isConfigured) throw configError();
        const cleanEmail = String(email || '').trim().toLowerCase();
        if (!cleanEmail || !cleanEmail.includes('@')) {
            throw new Error('Email không hợp lệ.');
        }
        await auth.sendPasswordResetEmail(cleanEmail);
        return true;
    }

    
    async function updateProfileData(data = {}) {
        if (!currentUser || !db) return false;
        try {
            const patch = {
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            };
            if (data.displayName !== undefined) {
                patch.displayName = String(data.displayName || '').trim();
                patch.username = patch.displayName;
            }
            if (data.username !== undefined) {
                patch.username = String(data.username || '').trim();
            }
            if (data.photoURL !== undefined) {
                patch.photoURL = String(data.photoURL || '');
                patch.avatarUrl = patch.photoURL;
            }
            if (data.dateOfBirth !== undefined) {
                patch.dateOfBirth = String(data.dateOfBirth || '');
            }

            // 1. Cập nhật Firebase Auth profile nếu khả dụng
            try {
                const authPatch = {};
                if (patch.displayName) authPatch.displayName = patch.displayName;
                if (patch.photoURL && !patch.photoURL.startsWith('data:')) {
                    authPatch.photoURL = patch.photoURL;
                }
                if (Object.keys(authPatch).length) {
                    await currentUser.updateProfile(authPatch);
                }
            } catch (e) {
                console.warn('Auth user.updateProfile non-blocking:', e);
            }

            // 2. Lưu trực tiếp vào doc Firestore users/{uid}
            await db.collection('users').doc(currentUser.uid).set(patch, { merge: true });

            // 3. Đồng bộ avatar và displayName vào progress để loadProgress trên thiết bị khác luôn lấy được
            try {
                const progressPatch = {};
                if (patch.photoURL) progressPatch.photoURL = patch.photoURL;
                if (patch.displayName) progressPatch.displayName = patch.displayName;
                if (Object.keys(progressPatch).length) {
                    await saveProgress(progressPatch);
                }
            } catch (e) {}

            // 4. Lưu local cache tức thì
            window.ghUserProfile = { ...(window.ghUserProfile || {}), ...patch };
            try {
                if (patch.photoURL) {
                    localStorage.setItem('gh_avatar_' + currentUser.uid, patch.photoURL);
                    localStorage.setItem('gh_current_avatar', patch.photoURL);
                }
                if (patch.displayName) {
                    localStorage.setItem('gh_name_' + currentUser.uid, patch.displayName);
                }
            } catch (e) {}

            // Cập nhật UI avatar tức thì
            try {
                const chip = document.getElementById('online-user-chip');
                if (chip) {
                    const avatar = patch.photoURL || './avatar.jpg';
                    const name = patch.displayName || currentUser.displayName || 'Tài khoản';
                    chip.innerHTML = '<img src="' + avatar + '" alt="" class="chip-avatar-img" onerror="this.src=\'./avatar.jpg\'" /> <span>' + name + '</span>';
                }
                const modalAvatar = document.getElementById('gh-profile-avatar');
                if (modalAvatar && patch.photoURL) {
                    modalAvatar.src = patch.photoURL;
                }
            } catch(e) {}

            return true;
        } catch (err) {
            console.error('Lỗi khi updateProfileData:', err);
            return false;
        }
    }

    // Public display name: never expose the full email address on the shared leaderboard.
    function publicName(name) {
        let n = String(name || '').trim();
        if (!n && currentUser) n = String(currentUser.displayName || '').trim();
        if (!n && currentUser?.email) n = currentUser.email.split('@')[0];
        if (n.includes('@')) n = n.split('@')[0];
        return (n || 'Học viên').slice(0, 40);
    }

    async function saveLeaderboard(entry) {
        if (!currentUser || !db || !entry) return false;
        try {
            const photo = String(entry.photoURL || '');
            const payload = {
                uid: currentUser.uid,
                displayName: publicName(entry.displayName),
                photoURL: photo.length <= 300000 ? photo : '',
                streak: Math.max(0, Number(entry.streak) || 0),
                weeklyXp: Number(entry.weeklyXp) || 0,
                monthlyXp: Number(entry.monthlyXp) || 0,
                weekKey: entry.weekKey || '',
                monthKey: entry.monthKey || '',
                level: Number(entry.level) || 1,
                highestLevel: Number(entry.highestLevel) || 1,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            };
            await db.collection('leaderboard').doc(currentUser.uid).set(payload, { merge: true });
            return true;
        } catch (e) {
            console.warn('saveLeaderboard non-fatal error:', e);
            return false;
        }
    }

    async function getLeaderboard(periodName = 'week') {
        if (!db) return [];
        try {
            const isMonth = periodName === 'month';
            const field = isMonth ? 'monthlyXp' : 'weeklyXp';
            const keyField = isMonth ? 'monthKey' : 'weekKey';
            const keys = window.GH?.progress?.periodKeys?.() || {};
            const currentKey = isMonth ? keys.monthKey : keys.weekKey;
            // Read every account row (not only those with XP) so all users' names are shown.
            const snap = await db.collection('leaderboard').limit(500).get();
            const rows = [];
            snap.forEach(doc => {
                const d = doc.data() || {};
                const stale = currentKey && d[keyField] && d[keyField] !== currentKey;
                rows.push({
                    uid: doc.id,
                    ...d,
                    displayName: (String(d.displayName || '').split('@')[0].trim() || 'Học viên').slice(0, 40),
                    [field]: stale ? 0 : (Number(d[field]) || 0)
                });
            });
            rows.sort((a, b) => (b[field] - a[field]) || ((Number(b.level) || 1) - (Number(a.level) || 1)) || String(a.displayName).localeCompare(String(b.displayName), 'vi'));
            return rows;
        } catch (e) {
            console.warn('getLeaderboard non-fatal error:', e);
            return [];
        }
    }

    window.ghAuth = {
        isConfigured: () => isConfigured && !!auth,
        getUser: () => currentUser,
        getProgress: () => ({ ...progressCache }),
        loadProgress: () => loadProgress(currentUser),
        saveProgress,
        deleteProgress,
        saveFavorite,
        removeFavorite,
        saveNote,
        migrateLegacyProgress: () => migrateLegacyProgress(currentUser),
        getProfile,
        updateProfileData,
        saveLeaderboard,
        getLeaderboard,
        register,
        login,
        logout,
        sendPasswordReset
    };

    bootstrap();
})();
