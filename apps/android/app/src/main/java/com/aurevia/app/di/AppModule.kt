package com.aurevia.app.di

import android.content.Context
import androidx.room.Room
import com.aurevia.app.data.local.AppDatabase
import com.aurevia.app.data.session.EncryptedSessionStorage
import com.aurevia.app.data.session.SessionStorage
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object AppModule {
    @Provides
    @Singleton
    fun provideDatabase(@ApplicationContext context: Context): AppDatabase =
        Room.databaseBuilder(context, AppDatabase::class.java, "aurevia-cache.db")
            .fallbackToDestructiveMigration(true)
            .build()

    @Provides
    @Singleton
    fun provideSessionStorage(impl: EncryptedSessionStorage): SessionStorage = impl
}
