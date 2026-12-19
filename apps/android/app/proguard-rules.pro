# Keep Room generated classes and Hilt entry points.
-keep class * extends androidx.room.RoomDatabase
-keep class com.aurevia.app.data.local.** { *; }
-keep,allowobfuscation @interface dagger.hilt.android.HiltAndroidApp
