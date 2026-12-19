package com.aurevia.app

import com.aurevia.app.domain.ServerUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerUrlTest {
    @Test fun addsSchemeWhenMissing() {
        assertEquals("http://192.168.1.20:4000", ServerUrl.normalize("192.168.1.20:4000"))
        assertEquals("http://10.0.2.2:4000", ServerUrl.normalize("http://10.0.2.2:4000/"))
        assertEquals("https://api.example.com", ServerUrl.normalize("https://api.example.com/"))
    }

    @Test fun stripsApiPrefixAndTrailingSlash() {
        assertEquals("https://api.example.com", ServerUrl.normalize("https://api.example.com/api/v1"))
        assertEquals("https://api.example.com", ServerUrl.normalize("https://api.example.com/api/v1/"))
        assertEquals("https://api.example.com", ServerUrl.normalize("https://api.example.com/api"))
        assertEquals("http://localhost:4000", ServerUrl.normalize("http://localhost:4000/api/v1"))
    }

    @Test fun keepsPathPrefixAndPort() {
        assertEquals("https://example.com/aurevia", ServerUrl.normalize("https://example.com/aurevia/"))
        assertEquals("http://10.0.2.2:4000", ServerUrl.normalize("10.0.2.2:4000"))
    }

    @Test fun rejectsInvalidAddresses() {
        assertNull(ServerUrl.normalize(""))
        assertNull(ServerUrl.normalize("   "))
        assertNull(ServerUrl.normalize("http://"))
        assertNull(ServerUrl.normalize("has space:4000"))
        assertNull(ServerUrl.normalize("ftp://example.com"))
        assertNull(ServerUrl.normalize("https://example.com/?x=1"))
        assertNull(ServerUrl.normalize("https://example.com/#frag"))
    }

    @Test fun buildsRetrofitBaseUrl() {
        assertEquals("http://10.0.2.2:4000/api/v1/", ServerUrl.baseUrl("http://10.0.2.2:4000"))
        assertEquals("https://api.example.com/api/v1/", ServerUrl.baseUrl("https://api.example.com/"))
    }

    @Test fun flagsPlainHttpAsInsecure() {
        assertTrue(ServerUrl.isInsecure("http://10.0.2.2:4000"))
        assertFalse(ServerUrl.isInsecure("https://api.example.com"))
    }
}
