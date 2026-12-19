package com.aurevia.app

import com.aurevia.app.data.remote.AppJson
import com.aurevia.app.data.remote.MeResponse
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement

/** Reads recorded API responses from src/test/resources/fixtures; unwraps {status, body} captures. */
object Fixtures {
    fun body(name: String): String {
        val text = Fixtures::class.java.classLoader!!.getResourceAsStream("fixtures/$name")
            ?.bufferedReader()?.use { it.readText() }
            ?: error("Missing fixture $name")
        val element: JsonElement = AppJson.json.parseToJsonElement(text)
        return if (element is JsonObject && "body" in element) element["body"].toString() else text
    }

    inline fun <reified T> decode(name: String): T =
        AppJson.json.decodeFromString(body(name))
}

fun meFixture(name: String): MeResponse = Fixtures.decode(name)
