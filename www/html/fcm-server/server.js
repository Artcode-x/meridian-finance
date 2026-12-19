const express = require('express');
const axios = require('axios');
const admin = require('firebase-admin');
const schedule = require('node-schedule');
const cors = require('cors');
const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config();

const ALERT_EMOJI = '🚨';

const app = express();
app.use(cors());
app.use(express.json());

app.use(express.static(path.join(__dirname)));

// ====================
// ГЛОБАЛЬНЫЕ ПЕРЕМЕННЫЕ И СЧЕТЧИКИ
// ====================
let isChecking = false;

// Счетчики для мониторинга производительности
global.dbStats = { queries: 0, totalTime: 0, slowQueries: 0 };
global.activeUsers = new Set(); // Уникальные deviceToken за последние 5 минут
global.endpointStats = {};
global.apiCalls = { total: 0, errors: 0, lastMinute: [] };

// Кэш для общего количества активных алертов (обновляется раз в минуту)
global.totalActiveAlerts = 0;

// ====================
// MYSQL DATABASE
// ====================
const pool = mysql.createPool({
    host: process.env.DB_HOST || '95.170.124.145',
    user: process.env.DB_USER || 'crypto_user',
    password: process.env.DB_PASSWORD || '!929370913',
    database: process.env.DB_NAME || 'crypto_alerts',
    port: process.env.DB_PORT || 3306,
    waitForConnections: true,
    connectionLimit: 20,
    queueLimit: 100,
    charset: 'utf8mb4',
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    idleTimeout: 60000,
    acquireTimeout: 10000
});

// Обертки для запросов к БД с метриками
async function dbRunWithMetrics(sql, params = []) {
    const start = Date.now();
    try {
        const [result] = await pool.execute(sql, params);
        const duration = Date.now() - start;
        
        global.dbStats.queries++;
        global.dbStats.totalTime += duration;
        if (duration > 200) {
            global.dbStats.slowQueries++;
            console.log(`[SLOW DB] ${duration}ms: ${sql.substring(0, 100)}...`);
        }
        
        return result;
    } catch (error) {
        console.error(`[DB ERROR] ${error.message}`);
        throw error;
    }
}

function dbRun(sql, params = []) {
    return dbRunWithMetrics(sql, params);
}

function dbGet(sql, params = []) {
    return dbRunWithMetrics(sql, params).then(result => result[0] || null);
}

function dbAll(sql, params = []) {
    return dbRunWithMetrics(sql, params).then(result => result);
}

// Функция для обновления кэша активных алертов
async function updateActiveAlertsCache() {
    try {
        const result = await dbGet('SELECT COUNT(*) as count FROM alerts WHERE is_active = 1 AND triggered_at IS NULL');
        global.totalActiveAlerts = result?.count || 0;
    } catch (error) {
        console.error('[ERROR] Failed to update active alerts cache:', error.message);
    }
}

// ====================
// FIREBASE INITIALIZATION
// ====================
let firebaseInitialized = false;
try {
    const serviceAccount = require('./service-account-key.json');
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
    });
    firebaseInitialized = true;
    console.log('[OK] Firebase Admin SDK initialized');
} catch (error) {
    console.error('[ERROR] Firebase initialization error:', error.message);
}

// ====================
// MIDDLEWARE ДЛЯ МОНИТОРИНГА
// ====================
app.use((req, res, next) => {
    const start = Date.now();
    const endpoint = req.path;
    
    // Считаем активных пользователей
    if (req.body?.deviceToken) {
        global.activeUsers.add(req.body.deviceToken);
    }
    
    res.on('finish', () => {
        const duration = Date.now() - start;
        const status = res.statusCode;
        
        if (!global.endpointStats[endpoint]) {
            global.endpointStats[endpoint] = { 
                count: 0, 
                totalTime: 0, 
                errors: 0,
                lastMinute: []
            };
        }
        
        global.endpointStats[endpoint].count++;
        global.endpointStats[endpoint].totalTime += duration;
        if (status >= 400) global.endpointStats[endpoint].errors++;
        
        global.endpointStats[endpoint].lastMinute.push({
            time: Date.now(),
            duration,
            status
        });
        
        global.endpointStats[endpoint].lastMinute = 
            global.endpointStats[endpoint].lastMinute.filter(
                call => call.time > Date.now() - 60000
            );
        
        if (duration > 500) {
            console.log(`[SLOW] ${req.method} ${endpoint} - ${duration}ms`);
        }
    });
    
    next();
});

// Очистка старых пользователей раз в 5 минут
setInterval(() => {
    global.activeUsers.clear();
}, 5 * 60 * 1000);

// ====================
// HELPER FUNCTIONS
// ====================
function generateServerId() {
    return Date.now().toString() + Math.random().toString(36).substr(2, 9);
}

function checkAlertCondition(alert, currentPrice) {
    if (!alert || !currentPrice) return false;
    
    const targetPrice = Number(alert.target_price);
    const currentPriceNum = Number(currentPrice);
    
    if (isNaN(targetPrice) || isNaN(currentPriceNum)) return false;
    
    switch (alert.alert_condition) {
        case 'above':
            return currentPriceNum >= targetPrice;
        case 'below':
            return currentPriceNum <= targetPrice;
        case 'equals':
            return Math.abs(currentPriceNum - targetPrice) < 0.01;
        default:
            return false;
    }
}

// ====================
// API ENDPOINTS
// ====================
app.post('/register-device', async (req, res) => {
    try {
        const { deviceToken, appState = 'active', platform } = req.body;
        
        if (!deviceToken) {
            return res.status(400).json({ error: 'deviceToken is required' });
        }
        
        const existing = await dbGet(
            'SELECT * FROM devices WHERE device_token = ?',
            [deviceToken]
        );
        
        if (existing) {
            await dbRun(
                `UPDATE devices SET last_seen = CURRENT_TIMESTAMP, app_state = ?, platform = ? 
                 WHERE device_token = ?`,
                [appState, platform, deviceToken]
            );
        } else {
            await dbRun(
                `INSERT INTO devices (device_token, platform, app_state) VALUES (?, ?, ?)`,
                [deviceToken, platform, appState]
            );
        }
        
        res.json({ 
            success: true, 
            message: 'Device registered',
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('[ERROR] Registration error:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/delete-alert', async (req, res) => {
    try {
        const { deviceToken, alertId, serverId } = req.body;
        
        if (!deviceToken || !alertId) {
            return res.status(400).json({ error: 'deviceToken and alertId are required' });
        }
        
        let alert = null;
        
        if (serverId) {
            alert = await dbGet(
                'SELECT * FROM alerts WHERE server_id = ? AND device_token = ?',
                [serverId, deviceToken]
            );
        }
        
        if (!alert) {
            alert = await dbGet(
                'SELECT * FROM alerts WHERE client_id = ? AND device_token = ?',
                [alertId, deviceToken]
            );
        }
        
        if (!alert) {
            return res.status(404).json({ error: 'Alert not found' });
        }
        
        await dbRun('DELETE FROM alerts WHERE id = ?', [alert.id]);
        
        // Обновляем кэш активных алертов
        await updateActiveAlertsCache();
        
        res.json({ 
            success: true, 
            message: 'Alert deleted successfully',
            alertId: alertId
        });
        
    } catch (error) {
        console.error('[DELETE] Ошибка:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/sync-alerts', async (req, res) => {
  try {
    const { deviceToken, alerts: clientAlerts = [], appState = 'active' } = req.body;
    
    if (!deviceToken) {
      return res.status(400).json({ error: 'deviceToken is required' });
    }
    
    await dbRun(
      `INSERT INTO devices (device_token, app_state) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE app_state = ?, last_seen = CURRENT_TIMESTAMP`,
      [deviceToken, appState, appState]
    );
    
    const existingAlerts = await dbAll(
      'SELECT server_id, client_id FROM alerts WHERE device_token = ?',
      [deviceToken]
    );
    
    const existingIds = new Set();
    existingAlerts.forEach(alert => {
      if (alert.client_id) existingIds.add(alert.client_id);
      if (alert.server_id) existingIds.add(alert.server_id);
    });
    
    const clientIds = new Set(clientAlerts.map(alert => alert.id));
    const idsToDelete = [...existingIds].filter(id => !clientIds.has(id));
    
    if (idsToDelete.length > 0) {
      for (let i = 0; i < idsToDelete.length; i += 100) {
        const batch = idsToDelete.slice(i, i + 100);
        const placeholders = batch.map(() => '?').join(',');
        
        await dbRun(
          `DELETE FROM alerts 
           WHERE device_token = ? AND (client_id IN (${placeholders}) OR server_id IN (${placeholders}))`,
          [deviceToken, ...batch, ...batch]
        );
      }
    }
    
    const activeClientAlerts = clientAlerts.filter(alert => 
      alert.isActive && !alert.triggeredAt
    );
    
    const inactiveClientAlerts = clientAlerts.filter(alert => 
      !alert.isActive || alert.triggeredAt
    );
    
    let syncedCount = 0;
    let createdCount = 0;
    let updatedCount = 0;
    const alertMappings = [];
    
    for (const clientAlert of activeClientAlerts) {
      try {
        const existing = await dbGet(
          'SELECT * FROM alerts WHERE device_token = ? AND client_id = ?',
          [deviceToken, clientAlert.id]
        );
        
        if (existing) {
          await dbRun(
            `UPDATE alerts SET 
             target_price = ?, alert_condition = ?, current_price = ?, 
             updated_at = CURRENT_TIMESTAMP, sync_status = 'synced',
             is_active = 1, triggered_at = NULL
             WHERE id = ?`,
            [
              clientAlert.targetPrice,
              clientAlert.condition,
              clientAlert.currentPrice,
              existing.id
            ]
          );
          
          alertMappings.push({
            clientId: clientAlert.id,
            serverId: existing.server_id
          });
          
          updatedCount++;
        } else {
          const serverId = generateServerId();
          const createdPrice = clientAlert.createdPrice || clientAlert.currentPrice;
          
          await dbRun(
            `INSERT INTO alerts 
             (server_id, client_id, device_token, coin_id, coin_name, coin_symbol,
              target_price, current_price, created_price, alert_condition,
              is_active, sync_status, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'synced', 'local')`,
            [
              serverId,
              clientAlert.id,
              deviceToken,
              clientAlert.coinId,
              clientAlert.coinName,
              clientAlert.coinSymbol,
              clientAlert.targetPrice,
              clientAlert.currentPrice,
              createdPrice,
              clientAlert.condition
            ]
          );
          
          alertMappings.push({
            clientId: clientAlert.id,
            serverId: serverId
          });
          
          createdCount++;
        }
        syncedCount++;
      } catch (alertError) {
        console.error(`[ERROR] Error processing alert ${clientAlert.id}:`, alertError);
      }
    }
    
    for (const clientAlert of inactiveClientAlerts) {
      try {
        const existing = await dbGet(
          'SELECT * FROM alerts WHERE device_token = ? AND client_id = ?',
          [deviceToken, clientAlert.id]
        );
        
        if (existing) {
          await dbRun(
            `UPDATE alerts SET 
             current_price = ?, 
             updated_at = CURRENT_TIMESTAMP, 
             sync_status = 'synced',
             is_active = 0,
             triggered_at = COALESCE(?, triggered_at)
             WHERE id = ?`,
            [
              clientAlert.currentPrice,
              clientAlert.triggeredAt || null,
              existing.id
            ]
          );
        } else {
          const serverId = generateServerId();
          const createdPrice = clientAlert.createdPrice || clientAlert.currentPrice;
          
          await dbRun(
            `INSERT INTO alerts 
             (server_id, client_id, device_token, coin_id, coin_name, coin_symbol,
              target_price, current_price, created_price, alert_condition,
              is_active, triggered_at, sync_status, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'synced', 'local')`,
            [
              serverId,
              clientAlert.id,
              deviceToken,
              clientAlert.coinId,
              clientAlert.coinName,
              clientAlert.coinSymbol,
              clientAlert.targetPrice,
              clientAlert.currentPrice,
              createdPrice,
              clientAlert.condition,
              clientAlert.triggeredAt || null,
            ]
          );
        }
      } catch (alertError) {
        console.error(`[ERROR] Error processing inactive alert ${clientAlert.id}:`, alertError);
      }
    }
    
    // Обновляем кэш активных алертов после синхронизации
    await updateActiveAlertsCache();
    
    res.json({ 
      success: true, 
      count: syncedCount,
      deletedCount: idsToDelete.length,
      alertMappings,
      serverTime: new Date().toISOString(),
      stats: {
        created: createdCount,
        updated: updatedCount,
        deleted: idsToDelete.length
      }
    });
    
  } catch (error) {
    console.error('[ERROR] Sync error:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/update-app-state', async (req, res) => {
    try {
        const { deviceToken, appState } = req.body;
        
        if (!deviceToken) {
            return res.status(400).json({ error: 'deviceToken is required' });
        }
        
        await dbRun(
            `UPDATE devices SET app_state = ?, last_seen = CURRENT_TIMESTAMP WHERE device_token = ?`,
            [appState, deviceToken]
        );
        
        res.json({ success: true });
    } catch (error) {
        console.error('[ERROR] Update app state error:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/get-alert-status', async (req, res) => {
    try {
        const { deviceToken } = req.body;
        
        if (!deviceToken) {
            return res.status(400).json({ error: 'deviceToken is required' });
        }
        
        const triggeredAlerts = await dbAll(
            `SELECT * FROM alerts 
             WHERE device_token = ? 
             AND triggered_at IS NOT NULL
             AND triggered_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)`,
            [deviceToken]
        );
        
        res.json({
            success: true,
            triggeredAlerts: triggeredAlerts
        });
    } catch (error) {
        console.error('[ERROR] Error getting alert status:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/ping', async (req, res) => {
    try {
        const deviceCount = await dbGet('SELECT COUNT(*) as count FROM devices');
        const alertCount = await dbGet('SELECT COUNT(*) as count FROM alerts');
        const activeAlertCount = await dbGet('SELECT COUNT(*) as count FROM alerts WHERE is_active = 1 AND triggered_at IS NULL');
        const triggeredCount = await dbGet('SELECT COUNT(*) as count FROM alerts WHERE triggered_at IS NOT NULL');
        
        res.json({
            status: 'ok',
            message: 'Server is running',
            timestamp: new Date().toISOString(),
            stats: {
                devices: deviceCount ? deviceCount.count : 0,
                alerts: {
                    total: alertCount ? alertCount.count : 0,
                    active: activeAlertCount ? activeAlertCount.count : 0,
                    triggered: triggeredCount ? triggeredCount.count : 0
                },
                firebase: firebaseInitialized ? 'connected' : 'disconnected',
                database: 'connected'
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/stats', async (req, res) => {
    try {
        const activeDevices = await dbGet(`
            SELECT COUNT(*) as count 
            FROM devices 
            WHERE last_seen > DATE_SUB(NOW(), INTERVAL 24 HOUR)
        `);
        
        const activeAlerts = await dbGet(`
            SELECT COUNT(*) as count 
            FROM alerts 
            WHERE is_active = 1 AND triggered_at IS NULL
        `);
        
        const triggeredToday = await dbGet(`
            SELECT COUNT(*) as count 
            FROM alerts 
            WHERE triggered_at IS NOT NULL 
            AND triggered_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)
        `);
        
        const totalTriggered = await dbGet(`
            SELECT COUNT(*) as count 
            FROM alerts 
            WHERE triggered_at IS NOT NULL
        `);
        
        const topCoins = await dbAll(`
            SELECT coin_id, coin_name, coin_symbol, COUNT(*) as count 
            FROM alerts 
            WHERE is_active = 1 AND triggered_at IS NULL
            GROUP BY coin_id, coin_name, coin_symbol 
            ORDER BY count DESC 
            LIMIT 10
        `);
        
        const cachedPrices = await dbGet('SELECT COUNT(*) as count FROM price_cache');
        
        res.json({
            devices: {
                active_24h: activeDevices?.count || 0
            },
            alerts: {
                active: activeAlerts?.count || 0,
                triggered_today: triggeredToday?.count || 0,
                total_triggered: totalTriggered?.count || 0,
                total: (activeAlerts?.count || 0) + (totalTriggered?.count || 0)
            },
            topCoins: topCoins || [],
            prices: {
                cached: cachedPrices?.count || 0
            }
        });
        
    } catch (error) {
        console.error('[ERROR] Stats error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ====================
// АДМИН ЭНДПОИНТ ДЛЯ ДЕТАЛЬНОЙ СТАТИСТИКИ
// ====================
app.get('/admin/stats', async (req, res) => {
    const token = req.query.token || req.headers['x-admin-token'];
    if (token !== 'ваш_секретный_токен_123') { // Замените на свой токен!
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    try {
        const devices = await dbGet('SELECT COUNT(*) as count FROM devices');
        const activeDevices = await dbGet('SELECT COUNT(*) as count FROM devices WHERE last_seen > DATE_SUB(NOW(), INTERVAL 24 HOUR)');
        const alerts = await dbGet('SELECT COUNT(*) as count FROM alerts WHERE is_active = 1 AND triggered_at IS NULL');
        const triggered = await dbGet('SELECT COUNT(*) as count FROM alerts WHERE triggered_at IS NOT NULL');
        
        const topCoins = await dbAll(`
            SELECT coin_symbol, COUNT(*) as count 
            FROM alerts WHERE is_active = 1 
            GROUP BY coin_symbol ORDER BY count DESC LIMIT 5
        `);
        
        res.json({
            timestamp: new Date().toISOString(),
            system: {
                memory: process.memoryUsage(),
                uptime: process.uptime(),
                node: process.version,
                pid: process.pid
            },
            database: {
                totalDevices: devices.count,
                active24h: activeDevices.count,
                activeAlerts: alerts.count,
                triggeredAlerts: triggered.count,
                topCoins: topCoins
            },
            performance: {
                apiCallsLastMin: global.apiCalls.lastMinute.length,
                apiErrors: global.apiCalls.errors,
                dbQueries: global.dbStats,
                endpoints: global.endpointStats
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ====================
// ФУНКЦИЯ ПОЛУЧЕНИЯ ЦЕН С RETRY МЕХАНИЗМОМ
// ====================
async function fetchCoinPrices(coinIds, retryCount = 0, maxRetries = 3) {
    if (coinIds.length === 0) return {};
    
    const apiStartTime = Date.now();
    
    try {
        const placeholders = coinIds.map(() => '?').join(',');
        const freshCachedPrices = await dbAll(
            `SELECT * FROM price_cache 
             WHERE coin_id IN (${placeholders}) 
             AND last_updated > DATE_SUB(NOW(), INTERVAL 15 MINUTE)`,
            coinIds
        );
        
        const freshCachedIds = freshCachedPrices.map(p => p.coin_id);
        const uncachedIds = coinIds.filter(id => !freshCachedIds.includes(id));
        
        const result = {};
        
        freshCachedPrices.forEach(p => {
            result[p.coin_id] = { usd: p.price };
        });
        
        if (uncachedIds.length === 0) {
            return result;
        }
        
        const batches = [];
        for (let i = 0; i < uncachedIds.length; i += 100) {
            batches.push(uncachedIds.slice(i, i + 100));
        }
        
        for (const batch of uncachedIds.length > 100 ? batches : [uncachedIds]) {
            try {
                global.apiCalls.total++;
                
                const ids = batch.join(',');
                
                const baseURL = process.env.COINGECKO_PRO_API_KEY 
                    ? 'https://pro-api.coingecko.com/api/v3'
                    : 'https://api.coingecko.com/api/v3';
                
                const response = await axios.get(
                    `${baseURL}/simple/price?ids=${ids}&vs_currencies=usd`,
                    {
                        timeout: 8000,
                        headers: process.env.COINGECKO_PRO_API_KEY ? {
                            'x-cg-pro-api-key': process.env.COINGECKO_PRO_API_KEY,
                            'Accept': 'application/json'
                        } : {
                            'Accept': 'application/json',
                            'User-Agent': 'CryptoAlertsServer/1.0'
                        }
                    }
                );
                
                global.apiCalls.lastMinute.push({ 
                    time: Date.now(), 
                    duration: Date.now() - apiStartTime,
                    success: true,
                    coins: batch.length
                });
                
                for (const [coinId, data] of Object.entries(response.data)) {
                    if (data?.usd) {
                        await dbRun(
                            `INSERT INTO price_cache (coin_id, price, source) 
                             VALUES (?, ?, 'coingecko')
                             ON DUPLICATE KEY UPDATE 
                             price = VALUES(price), 
                             last_updated = CURRENT_TIMESTAMP`,
                            [coinId, data.usd]
                        );
                        
                        result[coinId] = { usd: data.usd };
                    }
                }
                
                if (batches.length > 1 && batch !== batches[batches.length - 1]) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
                
            } catch (apiError) {
                global.apiCalls.errors++;
                global.apiCalls.lastMinute.push({ 
                    time: Date.now(), 
                    duration: Date.now() - apiStartTime,
                    success: false,
                    error: apiError.message
                });
                
                if (apiError.response?.status === 429 && retryCount < maxRetries) {
                    const retryAfter = apiError.response.headers['retry-after'] 
                        ? parseInt(apiError.response.headers['retry-after']) * 1000 
                        : Math.min(1000 * Math.pow(2, retryCount), 10000);
                    
                    await new Promise(resolve => setTimeout(resolve, retryAfter));
                    
                    const retryResult = await fetchCoinPrices(batch, retryCount + 1, maxRetries);
                    Object.assign(result, retryResult);
                    
                } else {
                    const stalePlaceholders = batch.map(() => '?').join(',');
                    const stalePrices = await dbAll(
                        `SELECT * FROM price_cache WHERE coin_id IN (${stalePlaceholders})`,
                        batch
                    );
                    
                    stalePrices.forEach(p => {
                        if (!result[p.coin_id]) {
                            result[p.coin_id] = { usd: p.price };
                        }
                    });
                }
            }
        }
        
        global.apiCalls.lastMinute = global.apiCalls.lastMinute.filter(
            call => call.time > Date.now() - 60000
        );
        
        return result;
        
    } catch (error) {
        const placeholders = coinIds.map(() => '?').join(',');
        const anyCache = await dbAll(
            `SELECT * FROM price_cache WHERE coin_id IN (${placeholders})`,
            coinIds
        );
        
        const result = {};
        anyCache.forEach(p => {
            result[p.coin_id] = { usd: p.price };
        });
        
        return result;
    }
}

// ====================
// ФУНКЦИИ ОТПРАВКИ УВЕДОМЛЕНИЙ И ПРОВЕРКИ АЛЕРТОВ
// ====================
async function sendFCMMessage(deviceToken, alert, currentPrice) {
    if (!firebaseInitialized) {
        return false;
    }
    
    try {
        const conditionText = alert.alert_condition === 'above' ? 'rose above' : 'fell below';
        
        const targetPrice = Number(alert.target_price);
        const currentPriceNum = Number(currentPrice);
        const coinSymbol = alert.coin_symbol || 'CRYPTO';
        const coinName = alert.coin_name || 'Crypto';
        
        if (isNaN(targetPrice) || isNaN(currentPriceNum)) {
            return false;
        }
        
        const triggeredAt = new Date().toISOString();
        
        const message = {
            token: deviceToken,
            notification: {
                title: `${ALERT_EMOJI} ${coinSymbol.toUpperCase()} Alert!`,
                body: `${coinName} ${conditionText} $${targetPrice.toFixed(2)}. Current: $${currentPriceNum.toFixed(2)}`
            },
            data: {
                type: 'price-alert',
                alertId: alert.client_id || alert.server_id,
                serverId: alert.server_id,
                coinId: alert.coin_id,
                coinName: coinName,
                coinSymbol: coinSymbol,
                targetPrice: targetPrice.toString(),
                currentPrice: currentPriceNum.toString(),
                condition: alert.alert_condition,
                triggeredAt: triggeredAt,
                source: 'server',
                isServerTriggered: 'true'
            },
            android: {
                priority: 'high',
                notification: {
                    channelId: 'price-alerts',
                    sound: 'default'
                }
            },
            apns: {
                payload: {
                    aps: {
                        alert: {
                            title: `${ALERT_EMOJI} ${coinSymbol.toUpperCase()} Alert!`,
                            body: `${coinName} ${conditionText} $${targetPrice.toFixed(2)}`
                        },
                        sound: 'default',
                        badge: 1
                    }
                }
            }
        };
        
        await admin.messaging().send(message);
        return true;
    } catch (error) {
        if (error.code === 'messaging/registration-token-not-registered') {
            await dbRun(
                'UPDATE devices SET is_active = 0 WHERE device_token = ?',
                [deviceToken]
            );
        }
        return false;
    }
}

async function checkAllAlerts() {
    if (isChecking) return;
    
    const checkStartTime = Date.now();
    
    isChecking = true;
    
    try {
        const activeAlerts = await dbAll(
            `SELECT a.*, d.device_token 
             FROM alerts a
             JOIN devices d ON a.device_token = d.device_token
             WHERE a.is_active = 1 
             AND a.triggered_at IS NULL
             AND d.is_active = 1
             AND d.last_seen > DATE_SUB(NOW(), INTERVAL 30 DAY)
             ORDER BY 
               a.last_checked IS NULL DESC,
               a.last_checked ASC
             LIMIT 300`
        );
        
        if (activeAlerts.length === 0) {
            isChecking = false;
            return;
        }
        
        const coinIds = [...new Set(activeAlerts.map(alert => alert.coin_id))];
        const prices = await fetchCoinPrices(coinIds);
        
        if (Object.keys(prices).length === 0) {
            isChecking = false;
            return;
        }
        
        let triggeredCount = 0;
        let updatedCount = 0;
        let missingCount = 0;
        
        for (const alert of activeAlerts) {
            const currentPrice = prices[alert.coin_id]?.usd;
            
            if (!currentPrice) {
                missingCount++;
                continue;
            }
            
            await dbRun(
                'UPDATE alerts SET last_checked = CURRENT_TIMESTAMP WHERE id = ?',
                [alert.id]
            );
            
            if (checkAlertCondition(alert, currentPrice)) {
                await dbRun(
                    `UPDATE alerts SET 
                     triggered_at = CURRENT_TIMESTAMP, 
                     is_active = 0, 
                     current_price = ?
                     WHERE id = ?`,
                    [currentPrice, alert.id]
                );
                
                await sendFCMMessage(alert.device_token, alert, currentPrice);
                triggeredCount++;
            } else {
                await dbRun(
                    'UPDATE alerts SET current_price = ? WHERE id = ?',
                    [currentPrice, alert.id]
                );
                updatedCount++;
            }
        }
        
        // Обновляем кэш активных алертов после проверки
        await updateActiveAlertsCache();
        
    } catch (error) {
        console.error('[ERROR] Error in checkAllAlerts:', error.message);
    } finally {
        isChecking = false;
    }
}

async function cleanupOldData() {
    try {
        const deviceResult = await dbRun(
            `DELETE FROM devices 
             WHERE last_seen < DATE_SUB(NOW(), INTERVAL 30 DAY) 
             AND is_active = 0`
        );
        
        const alertResult = await dbRun(
            `DELETE FROM alerts 
             WHERE triggered_at IS NOT NULL 
             AND triggered_at < DATE_SUB(NOW(), INTERVAL 30 DAY)`
        );
        
        const cacheResult = await dbRun(
            `DELETE FROM price_cache 
             WHERE last_updated < DATE_SUB(NOW(), INTERVAL 1 DAY)`
        );
        
        if (deviceResult.affectedRows > 0 || alertResult.affectedRows > 0 || cacheResult.affectedRows > 0) {
            console.log(`[CLEAN] Removed: ${deviceResult.affectedRows} devices, ${alertResult.affectedRows} alerts, ${cacheResult.affectedRows} cache entries`);
        }
    } catch (error) {
        console.error('[ERROR] Cleanup error:', error.message);
    }
}

// ====================
// МОНИТОРИНГ ПРОИЗВОДИТЕЛЬНОСТИ
// ====================
setInterval(async () => {
    // Обновляем кэш активных алертов перед выводом статистики
    await updateActiveAlertsCache();
    
    const mem = process.memoryUsage();
    const activeHandles = process._getActiveHandles().length;
    const dbConnections = pool.pool ? pool.pool._allConnections.length : 0;
    
    const apiLastMin = global.apiCalls.lastMinute || [];
    const apiCallsLastMin = apiLastMin.length;
    const apiErrorsLastMin = apiLastMin.filter(call => !call.success).length;
    const avgApiTime = apiLastMin.length > 0 
        ? Math.round(apiLastMin.reduce((sum, call) => sum + (call.duration || 0), 0) / apiLastMin.length)
        : 0;
    
    const totalRequests = Object.values(global.endpointStats).reduce((sum, stat) => sum + stat.count, 0);
    const slowRequests = Object.values(global.endpointStats).filter(stat => {
        const avgTime = stat.lastMinute.length > 0 
            ? stat.lastMinute.reduce((sum, call) => sum + call.duration, 0) / stat.lastMinute.length
            : 0;
        return avgTime > 500;
    }).length;
    
    const activeUsersCount = global.activeUsers.size;
    
    console.log(`\n[STATUS] ${new Date().toLocaleTimeString()} ` + '='.repeat(40));
    console.log(
        `👥 Users: ${activeUsersCount} active`
    );
	console.log(`🔔 Alerts: ${global.totalActiveAlerts} active`);
    console.log(
        `💾 Memory: ${Math.round(mem.heapUsed / 1024 / 1024)}/${Math.round(mem.heapTotal / 1024 / 1024)}MB` 
    );
	console.log( `🔄 Handles: ${activeHandles}`);
    console.log(
        `🗄️  DB: ${dbConnections} conn, ${global.dbStats.queries} q/min, ` +
        `${global.dbStats.slowQueries} slow`
    );
	console.log( `⏱️  Avg: ${global.dbStats.queries > 0 ? Math.round(global.dbStats.totalTime / global.dbStats.queries) : 0}ms`);
	
    console.log(
        `🌐 API: ${apiCallsLastMin} calls/min, ${apiErrorsLastMin} errors, ` +
        `avg ${avgApiTime}ms`
    );
    console.log(
        `📡 Requests: ${totalRequests} total, ${slowRequests} slow endpoints`
    );
    
    // Сброс счетчиков
    global.dbStats.queries = 0;
    global.dbStats.slowQueries = 0;
    global.dbStats.totalTime = 0;
    
    // Предупреждения
    if (mem.heapUsed / mem.heapTotal > 0.8) {
        console.log(`[WARN] High memory usage: ${Math.round(mem.heapUsed / mem.heapTotal * 100)}%`);
    }
    if (apiErrorsLastMin > 10) {
        console.log(`[WARN] High API error rate: ${apiErrorsLastMin} errors in last minute`);
    }
    
}, 60 * 1000);

// ====================
// СЕРВЕР STARTUP
// ====================
let isShuttingDown = false;
let scheduledJobs = [];

async function startServer() {
    try {
        const connection = await pool.getConnection();
        console.log('[OK] MySQL database connected successfully');
        
        try {
            await dbRun(`SELECT last_checked FROM alerts LIMIT 1`);
        } catch (e) {
            console.log('[DB] Adding last_checked column to alerts table...');
            await dbRun(`ALTER TABLE alerts ADD COLUMN last_checked TIMESTAMP NULL DEFAULT NULL`);
        }
        
        connection.release();

        // Инициализируем кэш активных алертов
        await updateActiveAlertsCache();

        const checkJob = schedule.scheduleJob('*/1 * * * *', () => {
            if (!isShuttingDown) {
                checkAllAlerts();
            }
        });
        scheduledJobs.push(checkJob);

        const cleanupJob = schedule.scheduleJob('0 3 * * *', () => {
            if (!isShuttingDown) {
                cleanupOldData();
            }
        });
        scheduledJobs.push(cleanupJob);

        setTimeout(() => {
            if (!isShuttingDown) {
                checkAllAlerts();
            }
        }, 10000);

        const PORT = process.env.PORT || 3000;
        const server = app.listen(PORT, () => {
            console.log('='.repeat(60));
            console.log('CRYPTO ALERTS SERVER');
            console.log('='.repeat(60));
            console.log(`Port: ${PORT}`);
            console.log(`Node.js: ${process.version}`);
            console.log(`Database: MySQL`);
            console.log(`Firebase: ${firebaseInitialized ? 'Connected' : 'Not connected'}`);
            console.log(`Alert checks: every minute (max 300 per check)`);
            console.log(`Retry mechanism: Enabled (max 3 attempts)`);
            console.log(`Cleanup: daily at 3:00`);
            console.log(`Мониторинг: активен`);
            console.log('='.repeat(60));
     });

        server.on('error', (error) => {
            if (error.code === 'EADDRINUSE') {
                console.error(`[ERROR] Port ${PORT} is already in use`);
            } else {
                console.error('[ERROR] Server error:', error);
            }
            process.exit(1);
        });

        process.on('SIGINT', gracefulShutdown);
        process.on('SIGTERM', gracefulShutdown);

    } catch (error) {
        console.error('[ERROR] Server startup error:', error.message);
        process.exit(1);
    }
}

async function gracefulShutdown() {
    if (isShuttingDown) return;
    isShuttingDown = true;
    
    console.log('\n[SHUTDOWN] Graceful shutdown initiated...');
    
    try {
        scheduledJobs.forEach(job => job?.cancel());
        await new Promise(resolve => setTimeout(resolve, 5000));
        await pool.end();
        console.log('[OK] Shutdown complete');
        process.exit(0);
    } catch (error) {
        console.error('[ERROR] Shutdown error:', error.message);
        process.exit(1);
    }
}

startServer();