import { describe, expect, test } from "bun:test"
import { isPublicAddress } from "./hosts"

describe("isPublicAddress", () => {
  test.each([
    "0.0.0.1",
    "10.1.2.3",
    "100.64.0.0",
    "100.127.255.255",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.0",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "239.255.255.255",
    "240.0.0.1",
    "255.255.255.255",
  ])("IPv4 %p is not public", (address) => {
    expect(isPublicAddress(address)).toBe(false)
  })

  test.each(["8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.0", "100.63.255.255", "100.128.0.0", "198.17.255.255"])(
    "IPv4 %p is public",
    (address) => {
      expect(isPublicAddress(address)).toBe(true)
    },
  )

  test.each([
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "64:ff9b::808:808",
    "100::1",
    "1fff:ffff::1",
    "4000::1",
    "2001::1",
    "2001:1ff::1",
    "2001:db8::1",
    "2002:808:808::1",
    "3fff::1",
    "3fff:fff::1",
  ])("IPv6 %p is not public", (address) => {
    expect(isPublicAddress(address)).toBe(false)
  })

  test.each(["2606:4700:4700::1111", "2001:4860:4860::8888", "2000::1", "2001:200::1", "3ffe::1", "3fff:1000::1"])(
    "IPv6 %p is public",
    (address) => {
      expect(isPublicAddress(address)).toBe(true)
    },
  )

  test.each(["::ffff:8.8.8.8", "::ffff:808:808", "::ffff:127.0.0.1", "::FFFF:7f00:1"])(
    "IPv4-mapped %p is never public",
    (address) => {
      expect(isPublicAddress(address)).toBe(false)
    },
  )

  test.each(["", "example.com", "1.2.3", "256.1.1.1", "[::1]", "2606:4700:4700::1111%eth0", " 8.8.8.8"])(
    "%p is not an address, so not public",
    (value) => {
      expect(isPublicAddress(value)).toBe(false)
    },
  )
})
