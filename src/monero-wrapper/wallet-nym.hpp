#pragma once

#include <map>
#include <stdexcept>
#include <string>

#include "nym-fetch.hpp"

/**
 * Whether each wallet is opened with Nym, by wallet ID, as setWalletNym last
 * declared it. This is in memory only. A choice stays when the wallet closes,
 * fails to open, or has its files deleted, so it always reaches the next
 * opening.
 */
class WalletNymChoices {
public:
  /** Takes "true" or "false", and refuses anything else. */
  void set(const std::string& walletId, const std::string& useNym) {
    if (useNym != "true" && useNym != "false") {
      throw std::runtime_error("Invalid useNym: must be true or false");
    }
    choices_[walletId] = useNym == "true" ? nymfetch::OpeningChoice::withNym
                                          : nymfetch::OpeningChoice::withoutNym;
  }

  nymfetch::OpeningChoice find(const std::string& walletId) const {
    const auto it = choices_.find(walletId);
    return it == choices_.end() ? nymfetch::OpeningChoice::notDeclared
                                : it->second;
  }

private:
  std::map<std::string, nymfetch::OpeningChoice> choices_;
};

/**
 * Carries what openWallet knows about the address, and the wallet's choice of
 * Nym, to the client of the new wallet. Goes back to the defaults on every
 * exit. All wallets share these two values, so openWallet calls have to run one
 * at a time, as they do on the serial bridge queue.
 */
class OpeningGuard {
public:
  OpeningGuard(bool addressUsable, nymfetch::OpeningChoice choice) {
    nymfetch::setOpeningAddressUsable(addressUsable);
    nymfetch::setOpeningChoice(choice);
  }
  ~OpeningGuard() {
    nymfetch::setOpeningAddressUsable(true);
    nymfetch::setOpeningChoice(nymfetch::OpeningChoice::notDeclared);
  }

  OpeningGuard(const OpeningGuard&) = delete;
  OpeningGuard& operator=(const OpeningGuard&) = delete;
};
