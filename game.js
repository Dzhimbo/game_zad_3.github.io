class NinjaPlatformer {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');
        this.ctx = this.canvas.getContext('2d');

        // Состояние
        this.gameState = 'menu';
        this.score = 0;
        this.level = 1;
        this.heightMeters = 0;
        this.bestScore = Number(localStorage.getItem('bestScore') || 0);

        this.hardcoreMode = false; // включается через чекбокс в настройках
        this.FATAL_FALL_METERS = 400; // порог «высота убивает» (в тех же единицах, что heightMeters / 5)
        this.FALL_RENDER_FRAMES = 500;  // длительность анимации падения
        this.FALL_REPEAT_CAP = 35;

        this.STARTING_LIVES = 4;
        this.lives = this.STARTING_LIVES;
        this.MAX_LIVES = 9;

        // Игрок
        this.player = {
            x: 0, y: 0,
            width: 30, height: 45,
            velocityX: 0, velocityY: 0,
            speed: 5, jumpForce: -15, gravity: 0.5,
            isJumping: false, isOnGround: false
        };

        // Комфорт управления
        this.coyoteFrames = 8;
        this.coyoteCounter = 0;
        this.invincibleFrames = 120;
        this.invincibleCounter = 0;

        // Мир
        this.platforms = [];
        this.enemies = [];
        this.kamikaze = [];
        this.coins = [];
        this.explosions = [];

        // Босс
        this.boss = null;
        this.bossBullets = [];
        this.bossTriggered = false;
        this.BOSS_TRIGGER_METERS = 500;

        // Земля
        this.ground = { y: 0, height: 50 };
        this.groundEnabled = true;           // Включена только в начале
        this.GROUND_VANISH_AT = 10;          // после 10 м земля пропадает

        // Настройки/ввод
        this.sensitivity = 5;
        this.keys = {};
        this.audioCtx = null;

        this.sprites = {
            player: new Image(),
            enemy: new Image(),
            kamikaze: new Image(),
            boss: new Image()
        };

        this.sprites.player.src = "hero.png";
        this.sprites.enemy.src = "enemy.png";
        this.sprites.kamikaze.src = "kamikaze.png";
        this.sprites.boss.src = "boss.png";

        // Цикл
        this._loopRunning = false;

        // Спавн врагов (таймеры для бесконечного спавна)
        this.enemySpawnTimer = 0;
        this.enemySpawnInterval = 400; // в тиках (-3 секунды при 60fps)
        this.kamikazeSpawnTimer = 0;
        this.kamikazeSpawnInterval = 550; // реже - на уровне 3

        this.extraLives = [];
        this.extraLifeSpawnTimer = 0;
        this.extraLifeSpawnInterval = 600; // ~10 секунд при 60fps

        // Механика повторных боссов
        this.nextBossTriggerAt = this.BOSS_TRIGGER_METERS; // высота (в "метрах" высоты) для следующего босса

        this.init();
    }

    init() {
        this.setupEventListeners();
        this.setResolution("600x600");
        this.setSensitivity(5);
        this.showScreen("mainMenu");
        const bestEl = document.getElementById('best');
        if (bestEl) bestEl.textContent = this.bestScore;
        this.updateHardcoreBadges();
    }

    setupEventListeners() {
        document.getElementById("startBtn").addEventListener("click", () => this.startGame());
        document.getElementById("settingsBtn").addEventListener("click", () => this.showScreen("settingsMenu"));
        document.getElementById("exitBtn").addEventListener("click", () => { if (confirm("Вы уверены, что хотите выйти?")) window.close(); });

        document.getElementById("backToMenuBtn").addEventListener("click", () => this.showScreen("mainMenu"));
        document.getElementById("resolutionSelect").addEventListener("change", (e) => this.setResolution(e.target.value));

        const sens = document.getElementById("sensitivity");
        const sensVal = document.getElementById("sensitivityValue");
        if (sens && sensVal) {
            sensVal.textContent = sens.value;
            sens.addEventListener("input", (e) => {
                const v = Number(e.target.value);
                sensVal.textContent = v;
                this.setSensitivity(v);
            });
        }

        document.getElementById("pauseBtn").addEventListener("click", () => this.pauseGame());
        document.getElementById("resumeBtn").addEventListener("click", () => this.resumeGame());
        document.getElementById("menuFromPauseBtn").addEventListener("click", () => this.returnToMenu());
        document.getElementById("restartBtn").addEventListener("click", () => this.restartGame());
        document.getElementById("menuFromGameOverBtn").addEventListener("click", () => this.returnToMenu());

        // Экран победы
        document.getElementById("continueBtn").addEventListener("click", () => this.continueAfterVictory());
        document.getElementById("menuFromVictoryBtn").addEventListener("click", () => this.returnToMenu());

        // Клавиатура
        document.addEventListener("keydown", (e) => {
            if (this.gameState === "playing" && ["Space","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.code)) e.preventDefault();

            if (this.gameState === "playing") {
                this.keys[e.code] = true;
                if (e.code === "Space" || e.code === "KeyW" || e.code === "ArrowUp") this.jump();
            }
            if (e.code === "Escape") {
                if (this.gameState === "playing") this.pauseGame();
                else if (this.gameState === "paused") this.resumeGame();
            }
        });
        document.addEventListener("keyup", (e) => { this.keys[e.code] = false; });
        window.addEventListener("blur", () => { this.keys = {}; });

        const hardcoreEl = document.getElementById("hardcoreToggle");
        if (hardcoreEl) {
            // Устанавливаем начальное положение галочки
            hardcoreEl.checked = this.hardcoreMode;

            // При клике сразу обновляем режим и визуальные бейджи
            hardcoreEl.addEventListener("change", (e) => {
                this.hardcoreMode = !!e.target.checked;
                this.playSfx('ui'); // Если есть звук клика
                this.updateHardcoreBadges(); // Мгновенное обновление вида
            });
        }
    }

    setSensitivity(value) {
        this.sensitivity = value;
        this.player.speed = 3 + 0.8 * (value - 1);
    }

    setResolution(res) {
        const [w, h] = res.split("x").map(Number);
        this.canvas.width = w;
        this.canvas.height = h;
        this.ground.y = h - this.ground.height;

        if (this.gameState === 'playing') {
            this.player.x = w / 2 - this.player.width / 2;
            this.player.y = this.ground.y - this.player.height - 10;
        }
    }

    showScreen(name) {
        document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
        document.getElementById(name).classList.add("active");

        this.gameState =
            name === "gameScreen" ? "playing" :
            name === "pauseMenu" ? "paused" :
            name === "gameOverScreen" ? "gameOver" :
            name === "victoryScreen" ? "victory" :
            "menu";

        if (this.gameState === "playing" && !this._loopRunning) this.gameLoop();
        this.updateHardcoreBadges();
    }

    startGame() {
        this.gameState = "playing";
        this.score = 0;
        this.level = 1;
        this.lives = this.STARTING_LIVES;
        this.heightMeters = 0;
        this.invincibleCounter = 0;

        this.player.x = this.canvas.width / 2 - this.player.width / 2;
        this.player.y = this.ground.y - this.player.height - 10;
        this.player.velocityX = 0;
        this.player.velocityY = 0;
        this.player.isJumping = false;

        this.platforms = [];
        this.enemies = [];
        this.kamikaze = [];
        this.coins = [];
        this.explosions = [];

        // Босс
        this.boss = null;
        this.bossBullets = [];
        this.bossTriggered = false;

        // Земля активна в начале
        this.groundEnabled = true;

        // сбрасываем таймеры спавна
        this.enemySpawnTimer = 0;
        this.kamikazeSpawnTimer = 0;

        // первый триггер босса по умолчанию
        this.nextBossTriggerAt = this.BOSS_TRIGGER_METERS;

        this.extraLifeSpawnTimer = 0;
        this.extraLives = [];

        this.generateInitialPlatforms();

        this.showScreen("gameScreen");
        this.updateUI();
    }

    generateInitialPlatforms() {
        const firstY = this.player.y - 100;
        this.platforms.push({ x: this.canvas.width / 2 - 75, y: firstY, width: 150, height: 15, type: "start", moveDirection: 1, moveSpeed: 0 });
        let y = firstY;
        for (let i = 0; i < 8; i++) y = this.generatePlatform(y);
    }

    generatePlatform(prevY) {
        const gap = 50 + Math.random() * 80;
        const w = 80 + Math.random() * 70;
        const x = Math.random() * (this.canvas.width - w);
        const y = prevY - gap;
        const type = Math.random() < 0.2 ? "moving" : "normal";
        const moveDirection = Math.random() > 0.5 ? 1 : -1;
        const moveSpeed = 1 + Math.random() * 1.5;

        this.platforms.push({ x, y, width: w, height: 15, type, moveDirection, moveSpeed });

        if (Math.random() < 0.35) {
            const cx = x + 8 + Math.random() * (w - 16);
            this.coins.push({ x: cx, y: y - 14, width: 12, height: 12, value: 50 });
        }
        return y;
    }

    handleInput() {
        if (this.keys["KeyA"] || this.keys["ArrowLeft"]) this.player.velocityX = -this.player.speed;
        else if (this.keys["KeyD"] || this.keys["ArrowRight"]) this.player.velocityX = this.player.speed;
        else this.player.velocityX = 0;
    }

    updatePhysics() {
        // Движение
        this.player.velocityY += this.player.gravity;
        this.player.x += this.player.velocityX;
        this.player.y += this.player.velocityY;
        this.extraLives.forEach(el => { if (el.lifeAge !== undefined) el.lifeAge--; });


        // Телепорт по X
        if (this.player.x < -this.player.width) this.player.x = this.canvas.width;
        else if (this.player.x > this.canvas.width) this.player.x = -this.player.width;

        if (this.boss && this.bossArea) {
            const leftBound = this.bossArea.left;
            const rightBound = this.bossArea.right - this.player.width;
            if (this.player.x < leftBound) this.player.x = leftBound;
            if (this.player.x > rightBound) this.player.x = rightBound;
        }

        // Платформы
        this.updatePlatformsMovement();

        // Коллизии
        this.checkCollisions();

        // Камера
        if (this.boss && this.bossLockCamera) {
            const minY = 50;
            if (this.player.y < minY) this.player.y = minY;
        } else {
            const threshold = this.canvas.height * 0.4;
            if (this.player.y < threshold) {
                const delta = threshold - this.player.y;

                this.player.y += delta;

                this.platforms.forEach(p => p.y += delta);
                this.enemies.forEach(e => e.y += delta);
                this.kamikaze.forEach(k => k.y += delta);
                this.coins.forEach(c => c.y += delta);
                this.explosions.forEach(ex => ex.y += delta);
                this.bossBullets.forEach(b => b.y += delta);
                this.extraLives.forEach(el => el.y += delta);
                if (this.boss) this.boss.y += delta;

                this.heightMeters += delta;
                this.score += Math.floor(delta / 5);
            }
        }

        // Отключаем землю после начала подъёма
        const meters = Math.floor(this.heightMeters / 5);

        if (!this.boss && this.groundEnabled && meters >= this.GROUND_VANISH_AT) {
            this.groundEnabled = false;
        }

        // Догенерация и чистка
        this.generateNewPlatforms();

        // Смерть при падении: как только ниже низа экрана — минус жизнь
        if (this.player.y > this.canvas.height) this.onFallDeath();

        // Таймеры/враги
        if (this.invincibleCounter > 0) this.invincibleCounter--;

        this.updateLevel();
        this.updateEnemies();
        this.updateKamikaze();

        // Босс и его атаки
        this.updateBoss();
        this.updateBossBullets();
        this.updateExplosions();
    }

    showFallingSequence(cb) {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const frames = this.FALL_RENDER_FRAMES;

        const plats = this.platforms.map(p => ({ x: p.x, y: p.y, width: p.width, height: p.height, type: p.type }));
        const enemies = this.enemies.map(e => ({ x: e.x, y: e.y, width: e.width, height: e.height }));
        const coins = this.coins.map(c => ({ x: c.x, y: c.y, width: c.width, height: c.height }));

        const approxPerRepeat = 100;
        const repeats = Math.min(this.FALL_REPEAT_CAP, Math.max(6, Math.floor((this.heightMeters / approxPerRepeat))));

        const layers = [];
        for (let r = 0; r < repeats; r++) {
            const offsetY = r * (h * 0.55);
            plats.forEach(p => layers.push({ x: p.x, y: p.y + offsetY, width: p.width, height: p.height, type: p.type }));
            enemies.forEach(e => layers.push({ x: e.x, y: e.y + offsetY, width: e.width, height: e.height, type: 'enemy' }));
            coins.forEach(c => layers.push({ x: c.x, y: c.y + offsetY, width: c.width, height: c.height, type: 'coin' }));
        }

        const playerX = Math.round(w / 2 - this.player.width / 2);
        const playerStartY = Math.round(h * 0.12);
        let frame = 0;
        const totalShift = h * repeats * 0.9;

        const easeOut = t => 1 - Math.pow(1 - t, 3);

        const step = () => {
            frame++;
            const t = Math.min(1, frame / frames);
            const ease = easeOut(t);
            const shift = ease * totalShift;

            ctx.clearRect(0, 0, w, h);

            this.drawBackground();
            ctx.save();
            ctx.fillStyle = "rgba(0,0,0,0.5)";
            ctx.fillRect(0, 0, w, h);
            ctx.restore();

            ctx.save();
            layers.forEach(obj => {
                const ry = obj.y + shift - totalShift;
                if (ry < -200 || ry > h + 200) return;
                if (obj.type === 'coin') {
                    ctx.beginPath();
                    ctx.fillStyle = "rgba(255,215,0,0.95)";
                    ctx.arc(obj.x + obj.width / 2, ry + obj.height / 2, obj.width / 2, 0, Math.PI * 2);
                    ctx.fill();
                } else if (obj.type === 'enemy') {
                    ctx.fillStyle = "rgba(192,57,43,0.95)";
                    ctx.fillRect(obj.x, ry, obj.width, obj.height);
                } else {
                    // platform
                    ctx.fillStyle = obj.type === "moving" ? "rgba(52,152,219,0.94)" : "rgba(39,174,96,0.94)";
                    if (obj.type === "start") ctx.fillStyle = "rgba(255,215,0,0.98)";
                    ctx.fillRect(obj.x, ry, obj.width, obj.height);
                }
            });
            ctx.restore();

            ctx.save();
            const bob = Math.sin(frame * 0.12) * 2;
            ctx.translate(playerX + this.player.width / 2, playerStartY + bob + (ease * (h * 0.45)));
            ctx.rotate(Math.sin(frame * 0.06) * 0.06);
            ctx.fillStyle = "#2C3E50";
            ctx.fillRect(-this.player.width / 2, -this.player.height / 2, this.player.width, this.player.height);
            ctx.fillStyle = "#D4AC0D";
            ctx.beginPath();
            ctx.arc(0, -this.player.height / 2 - 6, 16, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            ctx.save();
            ctx.fillStyle = "rgba(255,255,255,0.9)";
            ctx.font = "16px Segoe UI, Tahoma, sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("Ты падаешь назад сквозь все пройденные этажи...", w / 2, 28);
            ctx.restore();

            if (frame < frames) {
                requestAnimationFrame(step);
            } else {
                setTimeout(() => {
                    if (typeof cb === "function") cb();
                }, 620);
            }
        };

        requestAnimationFrame(step);
    }

    triggerFatalFall() {
        try { this.playSfx('hurt'); } catch(e) {}
        this.gameState = "fallingAnim";
        // запускаем анимацию — после неё вызовем gameOver()
        this.showFallingSequence(() => {
            // окончание демонстрации — гейм овер
            this.gameOver();
        });
    }

    onFallDeath() {
        // текущая высота в «метрах»
        const meters = Math.floor(this.heightMeters / 5);

        if (this.hardcoreMode && meters >= this.FATAL_FALL_METERS) {
            // фатальное падение только в хардкор-режиме
            this.triggerFatalFall();
            return;
        }

        // обычная логика потери жизни при падении (с неуязвимостью)
        this.lives--;
        this.invincibleCounter = this.invincibleFrames;
        this.playSfx('hurt');

        if (this.lives <= 0) {
            this.gameOver();
        } else {
            this.respawnPlayer();
        }
    }



    updatePlatformsMovement() {
        this.platforms.forEach(p => {
            if (p.type !== "moving") return;
            const prevX = p.x;
            p.x += p.moveSpeed * p.moveDirection;
            if (p.x <= 0 || p.x + p.width >= this.canvas.width) {
                p.moveDirection *= -1;
                p.x = Math.max(0, Math.min(p.x, this.canvas.width - p.width));
            }
            if (this.player.isOnGround &&
                Math.abs((this.player.y + this.player.height) - p.y) < 3 &&
                this.player.x + this.player.width > p.x &&
                this.player.x < p.x + p.width) {
                this.player.x += (p.x - prevX);
            }
        });
    }

    updateLevel() {
        const meters = Math.floor(this.heightMeters / 5);

        // Босс (триггер)
        this.checkBossTrigger(meters);

        // Во время босса не спавним обычных врагов
        if (this.boss) return;

        let newLevel = 1;
        if (meters >= 260) newLevel = 3;
        else if (meters >= 62) newLevel = 2;

        this.extraLifeSpawnTimer++;
        if (this.extraLifeSpawnTimer >= this.extraLifeSpawnInterval) {
            this.extraLifeSpawnTimer = 0;
            // иногда не появляться — добавим шанс 60%
            if (Math.random() < 0.6) this.generateExtraLife();
        }

        if (newLevel !== this.level) {
            this.level = newLevel;
            // разовая генерация при переходе уровня
            if (this.level >= 2) this.generateEnemies();
            if (this.level >= 3) this.generateKamikaze();
        }

        // периодический спавн врагов в зависимости от уровня
        if (this.level >= 2) {
            this.enemySpawnTimer++;
            if (this.enemySpawnTimer >= this.enemySpawnInterval) {
                this.enemySpawnTimer = 0;
                this.generateEnemies(1); // один враг каждые N тиков
            }
        }

        if (this.level >= 3) {
            this.kamikazeSpawnTimer++;
            if (this.kamikazeSpawnTimer >= this.kamikazeSpawnInterval) {
                this.kamikazeSpawnTimer = 0;
                this.generateKamikaze(1);
            }
        }
    }

    checkBossTrigger(meters) {
        // вызываем босса только если достигнута следующая метка, и сейчас нет босса и он не уже триггернут
        if (!this.boss && !this.bossTriggered && meters >= this.nextBossTriggerAt) {
            this.spawnBoss();
        }
    }

    spawnBoss() {
        this.bossTriggered = true;
        this.enemies = [];
        this.kamikaze = [];
        this.bossBullets = [];
        this.coins = [];

        // Генерируем сердечки, чтобы помочь игроку
        if(this.lives < this.MAX_LIVES) {
            this.generateExtraLife();
            this.generateExtraLife();
        }

        this.nextBossTriggerAt += this.BOSS_TRIGGER_METERS;

        this.enemySpawnTimer = 0;
        this.kamikazeSpawnTimer = 0;

        this.groundEnabled = true;
        this.ground.y = this.canvas.height - this.ground.height;

        this.boss = {
                x: this.canvas.width / 2 - 80,
                y: 80,
                width: 160, height: 120,
                hp: 1,
                speed: 1.5,
                dir: 1,

                state: 'moving',
                stateTimer: 0,

                burstCount: 0,
                burstMax: 3,
                fireRate: 30,
                cooldownTime: 250,

                phrases: ["ОТЧЕТ!", "ГДЕ KPI?", "ПРЕМИИ НЕ БУДЕТ!", "УВОЛЮ!", "СРОКИ ГОРЯТ!"]
        };

        // ограничиваем зону по X, чтобы игрок не мог спокойно уйти в сторону
        const pad = 20;
        this.bossArea = { left: pad, right: this.canvas.width - pad };

        // блокируем вертикальную камеру — игрок остаётся внизу поля
        this.bossLockCamera = true;

        // помещаем игрока в безопасную позицию (вниз по центру) и даём короткую неуязвимость
        this.player.x = this.canvas.width / 2 - this.player.width / 2;
        this.player.y = this.ground.y - this.player.height - 30;
        this.player.velocityX = 0;
        this.player.velocityY = 0;
        this.player.isOnGround = true;

        this.invincibleCounter = Math.max(this.invincibleCounter, 180);


        this.platforms = [];
        let currentY = this.ground.y - 80;
        for(let i = 0; i < 5; i++) {
                const isLeft = i % 2 === 0;
                const pWidth = 140;
                const pX = isLeft ? 50 : this.canvas.width - 50 - pWidth;

                this.platforms.push({
                    x: pX,
                    y: currentY,
                    width: pWidth,
                    height: 20,
                    type: 'normal'
                });

                currentY -= 90;
        }
    }

    updateBoss() {
        if (!this.boss) return;
        const b = this.boss;

        b.x += b.speed * b.dir;
        const left = 20, right = this.canvas.width - b.width - 20;

        if (b.x <= left) { b.x = left; b.dir = 1; }
        if (b.x >= right) { b.x = right; b.dir = -1; }


        if (b.state === 'moving') {
            b.stateTimer++;
            if (b.stateTimer >= b.cooldownTime) {
                b.state = 'attacking';
                b.stateTimer = 0;
                b.burstCount = 0;
            }
        }
        else if (b.state === 'attacking') {
            b.stateTimer++;

            if (b.stateTimer >= b.fireRate) {
                b.stateTimer = 0;

                const phrase = b.phrases[Math.floor(Math.random() * b.phrases.length)];
                this.shootTextBullet(phrase);
                this.playSfx('jump');

                b.burstCount++;

                if (b.burstCount >= b.burstMax) {
                    b.state = 'moving';
                    b.stateTimer = 0;
                    b.speed *= 1.1;
                }
            }
        }
    }

    shootTextBullet(text) {
        if (!this.boss) return;
        this.ctx.save();
        this.ctx.font = "bold 18px Segoe UI, Tahoma, sans-serif";
        const w = Math.ceil(this.ctx.measureText(text).width) + 20;
        this.ctx.restore();
        const h = 28;
        const x = this.boss.x + this.boss.width / 2 - w / 2;
        const y = this.boss.y + this.boss.height;

        const tx = this.player.x + this.player.width / 2;
        const ty = this.player.y + this.player.height / 2;
        let dx = tx - (x + w / 2);
        let dy = ty - (y + h / 2);
        const len = Math.hypot(dx, dy) || 1;
        // используем скорость снаряда от босса, иначе дефолт
        const baseSpeed = (this.boss && this.boss.bulletSpeed) ? this.boss.bulletSpeed : 3.2;
        dx = dx / len * baseSpeed;
        dy = Math.max(1.2, dy / len * baseSpeed);

        this.bossBullets.push({ x, y, width: w, height: h, vx: dx, vy: dy, text, color: "#FFB74D", stroke: "#8D6E63" });
    }

     updateBossBullets() {
        this.bossBullets = this.bossBullets.filter(b => {
            b.x += b.vx;
            b.y += b.vy;
            if (this.isColliding(this.player, b)) {
                if (this.invincibleCounter <= 0) {
                    this.lives--;
                    // Даем МНОГО неуязвимости
                    this.invincibleCounter = 180;
                    this.playSfx('hurt');

                    if (this.lives <= 0) {
                        this.gameOver();
                        return false;
                    }
                    return false;
                }
                return false;
            }
            return b.y < this.canvas.height + 300 && b.x > -300 && b.x < this.canvas.width + 300;
        });
    }

    generateEnemies(count = null) {
        const spawnCount = count !== null ? count : (this.level === 2 ? 2 : 3);
        for (let i = 0; i < spawnCount; i++) {
            // выбираем платформы, исключаем те, которые прямо под игроком (по X) или слишком близко по Y
            const safePlats = this.platforms.filter(p => {
                if (p.y >= this.canvas.height) return false;
                // не спавнить если по X платформа пересекает игрока
                const overlapX = (this.player.x + this.player.width > p.x - 10) && (this.player.x < p.x + p.width + 10);
                // не спавнить если платформа на той же высоте что и игрок
                const nearY = Math.abs(p.y - this.player.y) < 60;
                return !(overlapX && nearY);
            });
            if (safePlats.length === 0) continue;
            const p = safePlats[Math.floor(Math.random() * safePlats.length)];
            // снизил базовую скорость, чтобы сложность была мягче
            const speed = 0.6 + Math.random() * 0.9;
            this.enemies.push({ x: p.x + p.width / 2 - 15, y: p.y - 40, width: 30, height: 40, speed, direction: Math.random() > 0.5 ? 1 : -1 });
        }
    }

    generateKamikaze(count = 1) {
        for (let i = 0; i < count; i++) {
            const safePlats = this.platforms.filter(p => {
                if (p.y >= this.canvas.height) return false;
                const overlapX = (this.player.x + this.player.width > p.x - 10) && (this.player.x < p.x + p.width + 10);
                const nearY = Math.abs(p.y - this.player.y) < 80;
                return !(overlapX && nearY);
            });
            if (safePlats.length === 0) continue;
            const p = safePlats[Math.floor(Math.random() * safePlats.length)];
            const speed = 1.6 + Math.random() * 0.8; // чуть медленнее/помягче
            this.kamikaze.push({ x: p.x + p.width / 2 - 15, y: p.y - 40, width: 30, height: 40, speed, direction: Math.random() > 0.5 ? 1 : -1, blinkTimer: 0 });
        }
    }


    updateEnemies() {
        this.enemies.forEach(e => {
            e.x += e.speed * e.direction;
            if (e.x <= 0 || e.x + e.width >= this.canvas.width) e.direction *= -1;
        });
    }

    updateKamikaze() {
        const triggerDist = 42;
        const explodeRadius = 55;

        this.kamikaze = this.kamikaze.filter(k => {
            k.x += k.speed * k.direction;
            k.blinkTimer++;
            const kcx = k.x + k.width / 2, kcy = k.y + k.height / 2;
            const pcx = this.player.x + this.player.width / 2, pcy = this.player.y + this.player.height / 2;
            const dist = Math.hypot(kcx - pcx, kcy - pcy);
            if (dist < triggerDist) {
                this.explosions.push({ x: kcx, y: kcy, r: 10, maxR: explodeRadius, life: 18, alpha: 0.9 });
                if (this.invincibleCounter <= 0) {
                    this.lives--;
                    this.invincibleCounter = this.invincibleFrames;
                    this.playSfx('hurt');

                    if (this.lives <= 0) {
                        this.gameOver();
                    } else {
                        this.respawnPlayer();
                    }
                }
                return false;
            }
            if (k.x <= 0 || k.x + k.width >= this.canvas.width) k.direction *= -1;
            return true;
        });
    }

    updateExplosions() {
        this.explosions = this.explosions.filter(ex => {
            ex.r += (ex.maxR - ex.r) * 0.35;
            ex.alpha *= 0.9;
            ex.life--;
            return ex.life > 0;
        });
    }

    checkCollisions() {
        this.player.isOnGround = false;
        if (!this.player.isOnGround && this.coyoteCounter > 0) this.coyoteCounter--;

        // Земля только если включена
        if (this.groundEnabled) {
            if (this.player.y + this.player.height >= this.ground.y && this.player.velocityY > 0) {
                this.player.y = this.ground.y - this.player.height;
                this.player.velocityY = 0;
                this.player.isOnGround = true;
                this.player.isJumping = false;
                this.coyoteCounter = this.coyoteFrames;
            }
        }

        // Платформы
        this.platforms.forEach(p => {
            if (this.player.velocityY > 0 &&
                this.isColliding(this.player, p) &&
                (this.player.y + this.player.height - this.player.velocityY) <= p.y + 2) {
                this.player.y = p.y - this.player.height;
                this.player.velocityY = 0;
                this.player.isOnGround = true;
                this.player.isJumping = false;
                this.coyoteCounter = this.coyoteFrames;
                if (p.type === "moving") this.player.x += p.moveSpeed * p.moveDirection;
            }
        });

        // Монеты
        this.coins = this.coins.filter(c => {
            if (this.isColliding(this.player, c)) { this.score += c.value; this.playSfx('coin'); return false; }
            return c.y < this.canvas.height + 400;
        });

        // Доп. жизни (extra lives)
        this.extraLives = this.extraLives.filter(el => {
            if (this.isColliding(this.player, el)) {
                // даём жизнь, но не больше максимума
                this.lives = Math.min(this.MAX_LIVES, this.lives + (el.lifeValue || 1));
                // даём короткую неуязвимость после подбора
                this.invincibleCounter = this.invincibleFrames;
                this.playSfx('life');
                return false;
            }
            return el.y < this.canvas.height + 400 && (el.lifeAge === undefined || el.lifeAge > 0);
        });

        // Обычные враги
        this.enemies.forEach((e, i) => {
            if (!this.isColliding(this.player, e)) return;
            if (this.invincibleCounter > 0) return;
            const stomp = this.player.velocityY > 0 &&
                (this.player.y + this.player.height - this.player.velocityY) <= e.y + 10;
            if (stomp) {
                this.score += 500;
                this.enemies.splice(i, 1);
                this.player.velocityY = this.player.jumpForce * 0.7;
                this.playSfx('stomp');
            } else {
                this.lives--;
                this.invincibleCounter = this.invincibleFrames;
                this.playSfx('hurt');

                if (this.lives <= 0) {
                    this.gameOver();
                } else {
                    this.respawnPlayer();
                }
            }
        });

        // Камикадзе (на случай прямого контакта)
        this.kamikaze.forEach((k, i) => {
            if (!this.isColliding(this.player, k)) return;
            if (this.invincibleCounter > 0) return;
            const stomp = this.player.velocityY > 0 &&
                (this.player.y + this.player.height - this.player.velocityY) <= k.y + 10;
            if (stomp) {
                this.score += 500;
                this.kamikaze.splice(i, 1);
                this.player.velocityY = this.player.jumpForce * 0.7;
                this.playSfx('stomp');
            } else {
                this.lives--;
                this.invincibleCounter = this.invincibleFrames;
                this.playSfx('hurt');

                if (this.lives <= 0) {
                    this.gameOver();
                } else {
                    this.respawnPlayer();
                }
            }
        });

        // Босс
        if (this.boss && this.isColliding(this.player, this.boss)) {
            const stomp = this.player.velocityY > 0 &&
                (this.player.y + this.player.height - this.player.velocityY) <= this.boss.y + 20; // +20 запас для хитбокса

            if (stomp) {
                // УСПЕШНЫЙ ПРЫЖОК НА ГОЛОВУ
                this.boss.hp--;
                this.score += 1000;
                this.player.velocityY = this.player.jumpForce * 0.9; // Сильный отскок игрока вверх
                this.playSfx('stomp');

                // Очищаем пули, чтобы не мешали
                this.bossBullets = [];

                if (this.boss.hp <= 0) {
                    this.defeatBoss();
                } else {
                    // Перемещаем босса на 350 пикселей выше
                    this.boss.y -= 350;
                    // Делаем его злее (быстрее и чаще стреляет)
                    this.boss.speed *= 1.3;
                    this.boss.nextShot = 100;

                    // Генерируем платформы, чтобы к нему добраться!
                    let startY = this.player.y - 100;
                    for(let k=0; k<5; k++) {
                        startY = this.generatePlatform(startY);
                    }

                    // Разблокируем камеру, чтобы она поехала за игроком вверх
                    this.bossLockCamera = false;
                }

            } else if (this.invincibleCounter <= 0) {
                // ПОЛУЧЕНИЕ УРОНА ТЕЛОМ (если врезался снизу)
                this.lives--;
                // Даем МНОГО неуязвимости (3 секунды)
                this.invincibleCounter = 180;
                this.playSfx('hurt');

                // Игрок отскакивает от босса
                this.player.velocityY = 5;
                this.player.velocityX = (this.player.x < this.boss.x) ? -10 : 10;

                if (this.lives <= 0) this.gameOver();
                // УБРАЛИ respawnPlayer() — теперь тебя не телепортирует!
            }
        }
    }

    defeatBoss() {
        this.score += 5000;
        this.boss = null;
        this.bossBullets = [];
        // отмечаем, что бой окончен — следующий босс ждёт пока игрок поднимется ещё на BOSS_TRIGGER_METERS
        this.bossTriggered = false;

        this.bossArea = null;
        this.bossLockCamera = false;

        this.showVictoryScreen();
    }

    showVictoryScreen() {
        document.getElementById("victoryScore").textContent = this.score;
        document.getElementById("victoryHeight").textContent = Math.floor(this.heightMeters / 5);
        this.showScreen("victoryScreen"); // останавливает цикл
    }

    continueAfterVictory() {
        // чистим всё, что связано с боссом/ареной
        this.boss = null;
        this.bossBullets = [];
        this.bossTriggered = Infinity;
        this.bossArea = null;
        this.bossLockCamera = false;

        // убираем платформы/врагов/монеты/взрывы/доп. жизни, оставляем только очки и жизни
        this.platforms = [];
        this.enemies = [];
        this.kamikaze = [];
        this.coins = [];
        this.explosions = [];
        this.extraLives = [];

        // сбрасываем таймеры спавна, чтобы не было мгновенных всплесков
        this.enemySpawnTimer = 0;
        this.kamikazeSpawnTimer = 0;
        this.extraLifeSpawnTimer = 0;

        // после боя хотим вернуть стандартный режим подъёма (земля убрана, как и было при начале подъёма)
        this.groundEnabled = false;

        // позиционируем игрока примерно так, чтобы генерация платформ прошла корректно
        this.player.x = this.canvas.width / 2 - this.player.width / 2;
        // ставим игрока не внизу экрана — генерация initial платформ будет ориентироваться на player.y
        this.player.y = Math.max(120, Math.round(this.canvas.height * 0.45));
        this.player.velocityX = 0;
        this.player.velocityY = 0;
        this.player.isOnGround = false;
        this.invincibleCounter = Math.max(this.invincibleCounter, 180);

        // генерация новых стартовых платформ (как в начале игры), не трогаем score/lives/height
        this.generateInitialPlatforms();

        let startPlat = this.platforms.find(p => p.type === 'start');
        if (!startPlat) {
            // если нет метки start — выбираем платформу с наибольшим y (ближайшую к низу)
            startPlat = this.platforms.reduce((acc, p) => (acc == null || p.y > acc.y) ? p : acc, null);
        }

        if (startPlat) {
            this.player.x = startPlat.x + (startPlat.width / 2) - (this.player.width / 2);
            this.player.y = startPlat.y - this.player.height - 1;
            this.player.velocityY = 0;
            this.player.isOnGround = true;
            this.coyoteCounter = this.coyoteFrames;
        } else {
            // запасной вариант — центр экрана чуть выше низа
            this.player.x = this.canvas.width / 2 - this.player.width / 2;
            this.player.y = Math.max(120, this.canvas.height - this.player.height - 150);
            this.player.isOnGround = false;
        }

        // возвращаемся на игровой экран и продолжаем цикл
        this.showScreen("gameScreen");
        if (!this._loopRunning) this.gameLoop();
        this.updateUI();
    }

    isColliding(a, b) {
        return !(a.x + a.width <= b.x ||
                 a.x >= b.x + b.width ||
                 a.y + a.height <= b.y ||
                 a.y >= b.y + b.height);
    }

    generateNewPlatforms() {
        let top = Math.min(...this.platforms.map(p => p.y));
        if (!isFinite(top)) top = this.canvas.height;
        while (top > -200) top = this.generatePlatform(top);

        this.platforms = this.platforms.filter(p => p.y < this.canvas.height + 400);
        this.enemies = this.enemies.filter(e => e.y < this.canvas.height + 400);
        this.kamikaze = this.kamikaze.filter(k => k.y < this.canvas.height + 400);
        this.coins = this.coins.filter(c => c.y < this.canvas.height + 400);
        this.bossBullets = this.bossBullets.filter(b => b.y < this.canvas.height + 400);
        this.explosions = this.explosions.filter(ex => ex.y < this.canvas.height + 600);
        this.extraLives = this.extraLives.filter(el => el.y < this.canvas.height + 400 && (el.lifeAge === undefined || el.lifeAge > 0));
    }

    generateExtraLife() {
        // спавним на безопасной платформе (очень редко прямо под игроком)
        const safePlats = this.platforms.filter(p => {
            if (p.y >= this.canvas.height) return false;
            const overlapX = (this.player.x + this.player.width > p.x - 10) && (this.player.x < p.x + p.width + 10);
            const nearY = Math.abs(p.y - this.player.y) < 80;
            return !(overlapX && nearY);
        });
        if (safePlats.length === 0) return;
        const p = safePlats[Math.floor(Math.random() * safePlats.length)];
        const x = p.x + 8 + Math.random() * (p.width - 16);
        const y = p.y - 28;
        // width/height 20 — крупнее и легче подбирать
        this.extraLives.push({ x, y, width: 20, height: 20, lifeValue: 1, lifeAge: 900 }); // lifeAge — время жизни в тиках (~15s)
    }

    jump() {
        if (this.player.isOnGround || this.coyoteCounter > 0) {
            this.player.velocityY = this.player.jumpForce;
            this.player.isJumping = true;
            this.player.isOnGround = false;
            this.coyoteCounter = 0;
            this.playSfx('jump');
        }
    }

    respawnPlayer() {
        let candidate = null;
        let minDy = Infinity;
        for (const p of this.platforms) {
            if (p.y < this.canvas.height - 80 && p.y > 40) {
                const dy = Math.abs((p.y - this.player.height) - this.player.y);
                if (dy < minDy) { minDy = dy; candidate = p; }
            }
        }
        if (!candidate) {
            this.player.x = this.canvas.width / 2 - this.player.width / 2;
            this.player.y = 100;
        } else {
            this.player.x = candidate.x + candidate.width / 2 - this.player.width / 2;
            this.player.y = candidate.y - this.player.height - 1;
        }
        this.player.velocityY = 0;
        this.player.isJumping = false;
        this.invincibleCounter = this.invincibleFrames;
        this.updateUI();
    }

    pauseGame() { this.showScreen("pauseMenu"); }
    resumeGame() { this.showScreen("gameScreen"); }
    returnToMenu() { this.showScreen("mainMenu"); }

    gameOver() {
        document.getElementById("finalScore").textContent = this.score;
        document.getElementById("finalHeight").textContent = Math.floor(this.heightMeters / 5);
        document.getElementById("finalLevel").textContent = this.level;

        if (this.score > this.bestScore) {
            this.bestScore = this.score;
            localStorage.setItem('bestScore', String(this.bestScore));
        }
        const bestEl = document.getElementById('best');
        if (bestEl) bestEl.textContent = this.bestScore;

        this.showScreen("gameOverScreen");
    }

    restartGame() { this.startGame(); }

    updateUI() {
        document.getElementById("score").textContent = this.score;
        document.getElementById("height").textContent = Math.floor(this.heightMeters / 5);
        document.getElementById("level").textContent = this.level;
        document.getElementById("lives").textContent = this.lives;
        const bestEl = document.getElementById('best');
        if (bestEl) bestEl.textContent = this.bestScore;
    }

    // Отрисовка
    drawBackground() {
        const theme = this.getLevelTheme();
        const g = this.ctx.createLinearGradient(0, 0, 0, this.canvas.height);
        if (theme === "forest") { g.addColorStop(0, "#1e3c1e"); g.addColorStop(1, "#2E8B57"); }
        else if (theme === "mountain") { g.addColorStop(0, "#4a3520"); g.addColorStop(1, "#8B4513"); }
        else if (theme === "office") { g.addColorStop(0, "#2b2b2b"); g.addColorStop(1, "#444"); }
        else { g.addColorStop(0, "#000033"); g.addColorStop(1, "#00008B"); }
        this.ctx.fillStyle = g;
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }

    getLevelTheme() {
        if (this.boss) return "office";
        const m = Math.floor(this.heightMeters / 5);
        if (m >= 260) return "space";
        if (m >= 62) return "mountain";
        return "forest";
    }

    drawGround() {
        if (!this.groundEnabled) return;
        this.ctx.fillStyle = "#203020";
        this.ctx.fillRect(0, this.ground.y, this.canvas.width, this.ground.height);
    }

    drawPlayer() {
        this.ctx.save();
        if (this.invincibleCounter > 0) {
            // Мигание при неуязвимости
            if (Math.floor(Date.now() / 100) % 2 === 0) this.ctx.globalAlpha = 0.4;
        }

        // Если картинка загрузилась - рисуем её
        if (this.sprites.player.complete && this.sprites.player.naturalWidth !== 0) {
            // Отражение спрайта, если идем влево (опционально)
            // Для простоты рисуем как есть, растягивая на размер игрока
            this.ctx.drawImage(this.sprites.player, this.player.x, this.player.y, this.player.width, this.player.height);
        } else {
            // Запасной вариант (старый квадрат), если картинка не найдена
            this.ctx.fillStyle = "#2C3E50";
            this.ctx.fillRect(this.player.x, this.player.y, this.player.width, this.player.height);
        }
        this.ctx.restore();
    }

    drawExtraLives() {
        this.extraLives.forEach(el => {
            const x = el.x;
            const y = el.y;
            const w = el.width * 0.85;
            const h = el.height * 1.05;

            const cx = x + w / 2;
            const cy = y + h / 2;

            this.ctx.save();
            this.ctx.fillStyle = "#FF6B6B";
            this.ctx.strokeStyle = "rgba(0,0,0,0.12)";
            this.ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.06);

            this.ctx.beginPath();
            this.ctx.moveTo(cx, cy + h * 0.25);
            this.ctx.bezierCurveTo(
                cx + w * 0.55, cy - h * 0.2,
                cx + w, cy + h * 0.45,
                cx, cy + h * 0.85
            );
            this.ctx.bezierCurveTo(
                cx - w, cy + h * 0.45,
                cx - w * 0.55, cy - h * 0.2,
                cx, cy + h * 0.25
            );
            this.ctx.closePath();
            this.ctx.fill();
            this.ctx.stroke();

            this.ctx.restore();
        });
    }


    drawEnemies() {
        this.enemies.forEach(e => {
            if (this.sprites.enemy.complete && this.sprites.enemy.naturalWidth !== 0) {
                this.ctx.drawImage(this.sprites.enemy, e.x, e.y, e.width, e.height);
            } else {
                this.ctx.fillStyle = "#C0392B";
                this.ctx.fillRect(e.x, e.y, e.width, e.height);
            }
        });
    }

    drawKamikaze() {
        this.kamikaze.forEach(k => {
            const blink = Math.sin(k.blinkTimer * 0.3) > 0;

            if (this.sprites.kamikaze.complete && this.sprites.kamikaze.naturalWidth !== 0) {
                // Если мигает (перед взрывом) - можно накладывать фильтр или просто менять прозрачность
                this.ctx.save();
                if (blink) this.ctx.filter = "brightness(1.5) sepia(1) hue-rotate(-50deg) saturate(5)"; // Эффект красного мигания
                this.ctx.drawImage(this.sprites.kamikaze, k.x, k.y, k.width, k.height);
                this.ctx.restore();
            } else {
                this.ctx.fillStyle = blink ? "#FF6B6B" : "#8E44AD";
                this.ctx.fillRect(k.x, k.y, k.width, k.height);
            }
        });
    }

    drawCoins() {
        this.coins.forEach(c => {
            this.ctx.fillStyle = "#FFD700";
            this.ctx.beginPath();
            this.ctx.arc(c.x + c.width / 2, c.y + c.height / 2, c.width / 2, 0, Math.PI * 2);
            this.ctx.fill();
            this.ctx.fillStyle = "rgba(255,255,255,0.6)";
            this.ctx.beginPath();
            this.ctx.arc(c.x + c.width / 2 - 2, c.y + c.height / 2 - 2, c.width / 4, 0, Math.PI * 2);
            this.ctx.fill();
        });
    }

    drawBoss() {
        if (!this.boss) return;
        const b = this.boss;

        if (this.sprites.boss.complete && this.sprites.boss.naturalWidth !== 0) {
            this.ctx.drawImage(this.sprites.boss, b.x, b.y, b.width, b.height);
        } else {
            // Старый квадрат, если картинки нет
            this.ctx.fillStyle = "#222";
            this.ctx.fillRect(b.x, b.y, b.width, b.height);
            this.ctx.fillStyle = "#B71C1C";
            this.ctx.fillRect(b.x + b.width / 2 - 6, b.y + 10, 12, b.height - 20);
        }
    }

    drawBossHpBar() {
        if (!this.boss) return;
        const hp = this.boss.hp, maxHp = 3;
        const barW = 180, barH = 14;
        const x = this.canvas.width / 2 - barW / 2, y = 10;

        this.ctx.fillStyle = "rgba(0,0,0,0.6)";
        this.ctx.fillRect(x - 4, y - 4, barW + 8, barH + 8);
        this.ctx.fillStyle = "#555";
        this.ctx.fillRect(x, y, barW, barH);
        this.ctx.fillStyle = "#E53935";
        this.ctx.fillRect(x, y, barW * (hp / maxHp), barH);

        this.ctx.fillStyle = "#fff";
        this.ctx.font = "12px Segoe UI, Tahoma, sans-serif";
        this.ctx.textAlign = "center";
        this.ctx.textBaseline = "middle";
        this.ctx.fillText("НАЧАЛЬНИК", this.canvas.width / 2, y + barH + 10);
        this.ctx.textAlign = "left";
        this.ctx.textBaseline = "alphabetic";
    }

    drawBossBullets() {
        this.bossBullets.forEach(b => {
            this.ctx.fillStyle = b.color;
            this.ctx.strokeStyle = b.stroke;
            this.ctx.lineWidth = 2;
            this.ctx.fillRect(b.x, b.y, b.width, b.height);
            this.ctx.strokeRect(b.x, b.y, b.width, b.height);

            this.ctx.fillStyle = "#1b1b1b";
            this.ctx.font = "bold 18px Segoe UI, Tahoma, sans-serif";
            this.ctx.textBaseline = "middle";
            this.ctx.textAlign = "center";
            this.ctx.fillText(b.text, b.x + b.width / 2, b.y + b.height / 2);
            this.ctx.textAlign = "left";
            this.ctx.textBaseline = "alphabetic";
        });
    }

    drawExplosions() {
        this.explosions.forEach(ex => {
            this.ctx.save();
            this.ctx.globalAlpha = ex.alpha;
            const grd = this.ctx.createRadialGradient(ex.x, ex.y, 4, ex.x, ex.y, ex.r);
            grd.addColorStop(0, "#FFEE58");
            grd.addColorStop(0.5, "#FF7043");
            grd.addColorStop(1, "rgba(255,0,0,0)");
            this.ctx.fillStyle = grd;
            this.ctx.beginPath();
            this.ctx.arc(ex.x, ex.y, ex.r, 0, Math.PI * 2);
            this.ctx.fill();
            this.ctx.restore();
        });
    }

    drawPlatforms() {
        this.platforms.forEach(p => {
            this.ctx.fillStyle = p.type === "moving" ? "#3498DB" : "#27AE60";
            if (p.type === "start") this.ctx.fillStyle = "#FFD700";
            this.ctx.fillRect(p.x, p.y, p.width, p.height);
        });
    }


    drawLivesUI() {
        const pad = 8;
        const heartW = 18;
        const heartH = 18;
        const startX = pad;
        const startY = pad + 6;

        for (let i = 0; i < this.lives; i++) {
            const x = startX + i * (heartW + 6);
            const y = startY;

            const cx = x + heartW / 2;
            const cy = y + heartH / 2;

            this.ctx.save();
            this.ctx.fillStyle = "#FF6B6B";
            this.ctx.strokeStyle = "rgba(0,0,0,0.14)";
            this.ctx.lineWidth = 1;

            this.ctx.beginPath();
            this.ctx.moveTo(cx, cy + heartH * 0.18);
            this.ctx.bezierCurveTo(
                cx + heartW * 0.45, cy - heartH * 0.25,
                cx + heartW, cy + heartH * 0.32,
                cx, cy + heartH * 0.88
            );
            this.ctx.bezierCurveTo(
                cx - heartW, cy + heartH * 0.32,
                cx - heartW * 0.45, cy - heartH * 0.25,
                cx, cy + heartH * 0.18
            );
            this.ctx.closePath();
            this.ctx.fill();
            this.ctx.stroke();

            this.ctx.restore();
        }
    }

    drawHardcoreBanner() {
        if (!this.hardcoreMode) return;
        const pad = 8;
        const text = "Хардкор — высота убивает";
        this.ctx.save();
        this.ctx.font = "bold 13px Segoe UI, Tahoma, sans-serif";
        const tw = this.ctx.measureText(text).width + 12;
        const x = this.canvas.width - tw - pad;
        const y = pad;
        this.ctx.fillStyle = "rgba(200,20,20,0.95)";
        this.ctx.fillRect(x, y, tw, 22);
        this.ctx.fillStyle = "#fff";
        this.ctx.textAlign = "center";
        this.ctx.textBaseline = "middle";
        this.ctx.fillText(text, x + tw / 2, y + 11);
        this.ctx.restore();
    }

    render() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.drawBackground();
        this.drawGround();
        this.drawPlatforms();
        this.drawCoins();
        this.drawExtraLives();
        this.drawLivesUI();
        this.drawHardcoreBanner();
        if (!this.boss) {
            if (this.level >= 2) this.drawEnemies();
            if (this.level >= 3) this.drawKamikaze();
        }
        this.drawBoss();
        this.drawBossBullets();
        this.drawExplosions();
        this.drawPlayer();
    }

    playSfx(type) {
        try {
            if (!this.audioCtx) this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            const ctx = this.audioCtx;
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            let f = 440;
            if (type === 'coin') f = 880;
            else if (type === 'stomp') f = 220;
            else if (type === 'hurt') f = 110;
            else if (type === 'jump') f = 520;
            else if (type === 'life') f = 1200;
            o.type = 'sine';
            o.frequency.setValueAtTime(f, ctx.currentTime);
            g.gain.setValueAtTime(0.001, ctx.currentTime);
            g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.01);
            g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
            o.connect(g).connect(ctx.destination);
            o.start();
            o.stop(ctx.currentTime + 0.16);
        } catch (e) {}
    }

    updateHardcoreBadges() {
        const menuBadge = document.getElementById('menuHardcoreBadge');
        const gameBadge = document.getElementById('gameHardcoreBadge');
        const toggle = document.getElementById('hardcoreToggle');

        // Синхронизируем чекбокс (на случай если метод вызван программно)
        if (toggle) toggle.checked = this.hardcoreMode;

        if (this.hardcoreMode) {
            // Активное состояние: Красный, пульсирует, страшный текст
            if (menuBadge) {
                menuBadge.innerHTML = `💀 HARDCORE ON <span style="font-size:0.8em; opacity:0.8">| Падение = Смерть</span>`;
                menuBadge.className = "hardcore-badge pulse"; // Добавляем пульсацию из CSS
                menuBadge.style.display = "inline-flex";
            }
            if (gameBadge) {
                gameBadge.style.display = "inline-flex";
                gameBadge.className = "hardcore-badge small pulse";
            }
        } else {
            // Выключено: Мягкий цвет или скрыто
            if (menuBadge) {
                menuBadge.innerHTML = `☕ NORMAL <span style="font-size:0.8em; opacity:0.8">| Чекпоинты работают</span>`;
                menuBadge.className = "hardcore-badge"; // Убираем пульсацию
                menuBadge.style.background = "rgba(100, 255, 100, 0.1)"; // Зеленоватый оттенок
                menuBadge.style.borderColor = "rgba(100, 255, 100, 0.2)";
                menuBadge.style.color = "#badc58";
                menuBadge.style.display = "inline-flex";
            }
            if (gameBadge) {
                gameBadge.style.display = "none"; // В обычной игре бейдж не нужен
            }
        }
    }

    gameLoop() {
        if (this._loopRunning) return;
        this._loopRunning = true;
        const tick = () => {
            if (this.gameState === "playing") {
                this.handleInput();
                this.updatePhysics();
                this.updateUI();
                this.render();
                requestAnimationFrame(tick);
            } else {
                this._loopRunning = false;
            }
        };
        requestAnimationFrame(tick);
    }
}

window.addEventListener("load", () => {
    window.game = new NinjaPlatformer();
});