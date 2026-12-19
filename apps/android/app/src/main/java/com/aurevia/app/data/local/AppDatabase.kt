package com.aurevia.app.data.local

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

/** One cached API response (raw JSON keyed by resource). Cache-only — never the source of truth. */
@Entity(tableName = "cache_entries")
data class CacheEntryEntity(
    @PrimaryKey @ColumnInfo(name = "cache_key") val cacheKey: String,
    val payload: String,
    val updatedAt: Long,
)

/**
 * A permitted, non-financial action waiting to reach the server while offline.
 * Financial actions (payments, discounts, splits, refunds, shifts) are never stored here.
 */
@Entity(tableName = "pending_actions")
data class PendingActionEntity(
    @PrimaryKey val id: String,
    val kind: String,
    val targetId: String,
    val title: String,
    val description: String,
    val payload: String,
    val createdAt: Long,
    val attempts: Int = 0,
    val lastError: String? = null,
)

@Dao
interface CacheDao {
    @Query("SELECT * FROM cache_entries WHERE cache_key = :key")
    suspend fun get(key: String): CacheEntryEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(entry: CacheEntryEntity)

    @Query("DELETE FROM cache_entries WHERE cache_key = :key")
    suspend fun remove(key: String)

    @Query("DELETE FROM cache_entries WHERE cache_key LIKE :prefix || '%'")
    suspend fun removeByPrefix(prefix: String)

    @Query("DELETE FROM cache_entries")
    suspend fun clear()
}

@Dao
interface PendingActionDao {
    @Query("SELECT * FROM pending_actions ORDER BY createdAt ASC")
    suspend fun all(): List<PendingActionEntity>

    @Query("SELECT * FROM pending_actions ORDER BY createdAt ASC")
    fun observeAll(): Flow<List<PendingActionEntity>>

    @Query("SELECT * FROM pending_actions WHERE kind = :kind AND targetId = :targetId ORDER BY createdAt ASC")
    suspend fun forTarget(kind: String, targetId: String): List<PendingActionEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(action: PendingActionEntity)

    @Delete
    suspend fun delete(action: PendingActionEntity)

    @Query("UPDATE pending_actions SET attempts = :attempts, lastError = :lastError WHERE id = :id")
    suspend fun markAttempt(id: String, attempts: Int, lastError: String?)

    @Query("DELETE FROM pending_actions")
    suspend fun clear()
}

@Database(entities = [CacheEntryEntity::class, PendingActionEntity::class], version = 1, exportSchema = false)
abstract class AppDatabase : RoomDatabase() {
    abstract fun cacheDao(): CacheDao
    abstract fun pendingDao(): PendingActionDao
}
