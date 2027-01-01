package gg.tk.sage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AddressTest {
    private fun same(typed: String, origin: String) = assertEquals(typed, origin, originOf(typed))

    @Test fun `takes a name, or any page's address`() {
        same("notes.example.com", "https://notes.example.com")
        same("  Notes.Example.com/ ", "https://notes.example.com")
        same("https://notes.example.com/p/abc?x=1#y", "https://notes.example.com")
        same("https://notes.example.com:443/", "https://notes.example.com")
        same("notes.example.com:8443", "https://notes.example.com:8443")
        same("münchen.example", "https://xn--mnchen-3ya.example")
    }

    @Test fun `is always secure, except for a server on this device`() {
        same("http://notes.example.com", "https://notes.example.com")
        same("localhost:5190", "http://localhost:5190")
        same("http://localhost:5190/search", "http://localhost:5190")
    }

    @Test fun `turns away what isn't an address`() {
        for (typed in listOf("", "   ", "my notes", "notes", "https://", "me@example.com", "https://sage.tk.gg@evil.example", "notes.example.com:99999", "notes.example.com:x", "a..b", "javascript:alert(1)"))
            assertNull(typed, originOf(typed))
    }

    @Test fun `keeps a file's name in its folder`() {
        assertEquals("_.._etc_passwd", safeName("/../etc/passwd"))
        assertEquals("report.pdf", safeName("report.pdf"))
        assertEquals("file", safeName(" .. "))
        assertEquals("Ünïcode — notes.md", safeName("Ünïcode — notes.md"))
    }
}
