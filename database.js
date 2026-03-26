const mysql = require('mysql2/promise');

const db = mysql.createPool({
    host: 'localhost',
    user: 'root', 
    password: 'admin123',
    database: 'db_asisten_kuliah',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

module.exports = db;